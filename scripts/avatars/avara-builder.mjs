import { installedPreviews, localFile, namingPalette } from "./avara-catalog.mjs";
import { validHumanBuild } from "./avara-warehouse-assets.mjs";
// AVARA Humans on Demand: dev-only build endpoint (vite dev server, 127.0.0.1).
// Runs Blender headless with hg_build_from_spec.py. User text never reaches a shell:
// the spec is validated, written to a private temp file and passed as an argv entry.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DIR_RE = /^avara-\d{8}-\d{6}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(glb|jpg|json)$/;
const TYPES = { glb: "model/gltf-binary", jpg: "image/jpeg", json: "application/json" };
const MAX_LINES = 400;

const run = (command, args, options, onLine) => new Promise((done) => {
  const child = spawn(command, args, { ...options, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  let buffer = "";
  const feed = (chunk) => {
    buffer += chunk.toString();
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() ?? "";
    for (const line of parts) if (line.trim()) onLine(line);
  };
  child.stdout.on("data", feed);
  child.stderr.on("data", feed);
  child.on("error", (error) => { if (error.name !== "AbortError") onLine(`spawn error: ${error.message}`); });
  child.on("close", (code) => { if (buffer.trim()) onLine(buffer); done(code ?? -1); });
});

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function registerAvaraBuilder(middlewares, {
  root, isLocal, repoRoot = resolve(root, "../.."),
  contentRoot = join(homedir(), "HumGen3D"),
  namingRoot = process.env.AVARA_NAMING_SKILL || join(repoRoot, "core-x/skills/character-naming"),
  blender = process.env.AVARA_BLENDER || "/Applications/Blender.app/Contents/MacOS/Blender",
  python = process.env.AVARA_PYTHON || (existsSync(join(repoRoot, ".venv/bin/python3"))
    ? join(repoRoot, ".venv/bin/python3") : "python3"),
}) {
  // Only serve the reviewed project wordmark. No file or URL supplied by the browser.
  const wordmark = process.env.AVARA_OINK_LOGO || resolve(repoRoot,
    "../monstera-coorp/Packages/MonsteraKit/Sources/MCDesignSystem/Resources/Media.xcassets/oink-logo.imageset/oink-logo.svg");
  const outRoot = resolve(root, "var/hg-out");
  const schemaPath = resolve(root, "docs/skills/humans-on-demand/human-spec.schema.json");
  const builder = resolve(root, "scripts/avatars/hg_build_from_spec.py");
  const validator = resolve(root, "scripts/avatars/hg_validate_spec.py");
  const rangesVersion = JSON.parse(readFileSync(resolve(root, "docs/skills/humans-on-demand/ranges.json"), "utf8")).version;
  let previews;
  const catalog = () => previews ??= installedPreviews(contentRoot, JSON.parse(readFileSync(schemaPath, "utf8")));
  let job = null;
  let lastSuccessfulBuildMs = null;

  const send = (res, status, body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(body));
  };
  const readBody = (req, limit) => new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { fail(new Error("Request body too large.")); req.destroy(); } else chunks.push(chunk);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
  const view = (current) => ({
    id: current.id, state: current.state, startedAt: current.startedAt, endedAt: current.endedAt ?? null,
    code: current.code ?? null, errors: current.errors ?? [], lines: current.lines.slice(-60), lineCount: current.lineCount,
    human: current.human ?? null,
    stage: current.stage ?? current.state, progress: current.progress ?? 0,
    etaSeconds: current.state === "running" && lastSuccessfulBuildMs !== null
      ? Math.max(0, Math.ceil((lastSuccessfulBuildMs - (Date.now() - current.startedAt)) / 1000)) : null,
  });
  const describe = async (dir) => {
    const folder = join(outRoot, dir);
    if (existsSync(join(folder, ".cancelled"))) return null;
    const batch = JSON.parse(await readFile(join(folder, "batch.json"), "utf8"));
    const avatar = batch.avatars?.find((row) => row.export === "pass" && row.file) ?? batch.avatars?.[0];
    if (!avatar?.file || !FILE_RE.test(avatar.file) || !existsSync(join(folder, avatar.file))) return null;
    const base = avatar.file.replace(/\.glb$/, "");
    const readJson = async (name) => { try { return JSON.parse(await readFile(join(folder, name), "utf8")); } catch { return null; } };
    const canonical = await readJson("human.json");
    const spec = canonical?.spec ?? await readJson(`${base}.spec.json`);
    const sidecar = await readJson(`${base}.json`);
    const thumb = existsSync(join(folder, `${base}.preview.jpg`)) ? `/api/avara/humans/${dir}/${base}.preview.jpg` : null;
    const metadata = canonical ?? {
      version: 1, id: dir, spec, rangesVersion, report: avatar,
      thumbnail: thumb ? `${base}.preview.jpg` : null, warehouseId: null,
      file: avatar.file, sha256: sidecar?.sha256 ?? null,
    };
    if (!validHumanBuild(metadata)) return null;
    return {
      metadata,
      id: dir, name: spec?.name ?? base, createdAt: statSync(join(folder, "batch.json")).mtime.toISOString(),
      file: avatar.file, glb: `/api/avara/humans/${dir}/${avatar.file}`, thumbnail: thumb,
      pass: avatar.export === "pass" && sidecar?.export === "pass", gender: spec?.gender ?? null, spec,
      sha256: sidecar?.sha256 ?? null, sizeBytes: statSync(join(folder, avatar.file)).size,
      bakedTextures: Boolean(sidecar?.textures?.baked ?? spec?.export?.bakeTextures),
    };
  };

  const startBuild = async (req, res) => {
    if (["validating", "running", "cancelling"].includes(job?.state)) return send(res, 409, { error: "A build is already running.", id: job.id });
    const id = `avara-${stamp()}`;
    const outDir = join(outRoot, id);
    if (existsSync(outDir)) return send(res, 409, { error: "That output folder already exists; try again in a second." });
    const current = { id, state: "validating", stage: "Validating spec", progress: 5, lines: [], lineCount: 0, startedAt: Date.now(), controller: new AbortController() };
    job = current;
    const push = (line) => { current.lineCount += 1; current.lines.push(line.slice(0, 400)); if (current.lines.length > MAX_LINES) current.lines.shift(); };
    const temp = await mkdtemp(join(tmpdir(), "avara-spec-"));
    const cleanup = () => rm(temp, { recursive: true, force: true });
    try {
      const body = JSON.parse(await readBody(req, 256 * 1024));
      const spec = body?.spec;
      const parent = body?.parentId;
      if (parent != null && (typeof parent !== "string" || !DIR_RE.test(parent) || parent === id))
        throw Object.assign(new Error("Invalid source version."), { status: 400 });
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw Object.assign(new Error("Send { spec } as a JSON object."), { status: 400 });
      const specPath = join(temp, "spec.json");
      await writeFile(specPath, JSON.stringify(spec), { mode: 0o600 });
      const errors = [];
      const code = await run(python, [validator, schemaPath, specPath], { cwd: root }, (line) => {
        try { errors.push(...JSON.parse(line)); } catch { errors.push(line); }
      });
      if (code !== 0) {
        Object.assign(current, { state: "failed", errors, endedAt: Date.now(), code });
        await cleanup();
        return send(res, 422, { error: "The spec does not match the human-spec schema.", errors });
      }
      // Exclusively reserve the new directory, including across simultaneous local previews.
      await mkdir(outRoot, { recursive: true });
      await mkdir(outDir, { mode: 0o700 });
      Object.assign(current, { state: "running", stage: "Preparing human", progress: 15 });
      push(`Validated spec "${spec.name}"; starting Blender.`);
      const userConfig = join(temp, "blender-config");
      run(blender, [
        "-b", "--factory-startup", "-noaudio", "--python-exit-code", "1",
        "--python", builder, "--", "--spec", specPath, "--output", outDir, "--thumbnail", "--bake-textures",
      ], { cwd: root, signal: current.controller.signal, env: { ...process.env, BLENDER_USER_CONFIG: userConfig } }, (line) => {
        push(line);
        if (/AVARA_STAGE rendering/u.test(line)) Object.assign(current, { stage: "Rendering preview", progress: 45 });
        else if (/AVARA_STAGE exporting/u.test(line)) Object.assign(current, { stage: "Baking and exporting GLB", progress: 55 });
        else if (/AVARA_STAGE rigging/u.test(line)) Object.assign(current, { stage: "Adapting rig and visemes", progress: 35 });
      }).then(async (exit) => {
        current.code = exit;
        try { current.human = exit === 0 && !current.controller.signal.aborted ? await describe(id) : null; } catch (error) { push(`describe failed: ${error.message}`); }
        current.state = current.controller.signal.aborted ? "cancelled" : exit === 0 && current.human ? "done" : "failed";
        if (current.state === "done") {
          try {
            if (parent) current.human.metadata.report.parentId = parent;
            await writeFile(join(outDir, "human.json"), JSON.stringify(current.human.metadata, null, 2), { flag: "wx" });
            current.progress = 100;
            lastSuccessfulBuildMs = Date.now() - current.startedAt;
          } catch (error) {
            push(`Could not save build metadata: ${error.message}`);
            current.state = "failed";
          }
        }
        current.stage = current.state;
        current.endedAt = Date.now();
        await cleanup();
      });
      return send(res, 202, view(current));
    } catch (error) {
      Object.assign(current, { state: "failed", errors: [error.message], endedAt: Date.now() });
      await cleanup();
      return send(res, error.status ?? 400, { error: error.message });
    }
  };

  middlewares.use("/api/avara", async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    if (!isLocal(req, method)) return send(res, 403, { error: "AVARA builds accept local same-origin requests only." });
    try {
      if (method === "GET" && url.pathname === "/graphics/oink.svg") {
        const svg = await readFile(wordmark).catch(() => null);
        if (!svg || createHash("sha256").update(svg).digest("hex") !==
            "9129006e9ea26bee7d78f57ecbd80d3f047ea16df4936e0b4402d680462e51d3")
          return send(res, 404, { error: "Local wordmark unavailable." });
        res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "private, no-store",
          "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin" });
        return res.end(svg);
      }
      if (method === "GET" && url.pathname === "/catalog") {
        const { items } = await catalog();
        const naming = await namingPalette(namingRoot).catch(() => null);
        return send(res, 200, { items, naming });
      }
      const thumb = /^\/thumb\/([a-f0-9]{64})$/.exec(url.pathname);
      if (method === "GET" && thumb) {
        const file = (await catalog()).files.get(thumb[1]);
        if (!file || !await localFile(await realpath(contentRoot), file)) return send(res, 404, { error: "Preview unavailable." });
        res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store",
          "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff" });
        return createReadStream(file).on("error", () => res.destroy()).pipe(res);
      }
      if (url.pathname === "/build" && method === "GET") return send(res, 200, job ? view(job) : { state: "idle" });
      if (url.pathname === "/build/cancel" && method === "POST") {
        const { id } = JSON.parse(await readBody(req, 4096));
        if (job?.id !== id || job.state !== "running") return send(res, 409, { error: "That build is not running." });
        job.state = "cancelling";
        job.stage = "Stopping Blender";
        job.controller.abort();
        const folder = join(outRoot, id);
        if (existsSync(folder)) await writeFile(join(folder, ".cancelled"), "", { flag: "wx" }).catch(() => undefined);
        return send(res, 202, view(job));
      }
      if (url.pathname === "/build" && method === "POST") return await startBuild(req, res);
      if (url.pathname === "/humans" && method === "GET") {
        const dirs = existsSync(outRoot) ? (await readdir(outRoot)).filter((name) => DIR_RE.test(name)).sort().reverse() : [];
        const humans = [];
        for (const dir of dirs) {
          if (job?.id === dir && job.state !== "done") continue;
          try { const human = await describe(dir); if (human) humans.push(human); } catch { /* incomplete build */ }
        }
        return send(res, 200, { humans });
      }
      const localBuild = /^\/humans\/(avara-\d{8}-\d{6})$/.exec(url.pathname);
      if (method === "DELETE" && localBuild) {
        if (req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, { error: "Local origin required." });
        const id = localBuild[1];
        if (job?.id === id && job.state !== "done") return send(res, 409, { error: "Build is busy." });
        const folder = join(outRoot, id);
        if (await realpath(folder).catch(() => null) !== folder || !await describe(id).catch(() => null)) {
          return send(res, 404, { error: "Local build unavailable." });
        }
        // Move the entire private build atomically, outside the gallery and asset route patterns.
        await rename(folder, join(outRoot, `.deleted-${id}-${randomUUID()}`));
        if (job?.id === id) job = null;
        return send(res, 200, { deleted: id });
      }
      const match = /^\/humans\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (match && method === "GET" && DIR_RE.test(match[1]) && FILE_RE.test(match[2])) {
        const folder = join(outRoot, match[1]);
        const path = join(folder, match[2]);
        if (existsSync(join(folder, ".cancelled")) || !existsSync(path)) return send(res, 404, { error: "Not found" });
        const file = await realpath(path);
        if (file !== path) return send(res, 404, { error: "Not found" });
        res.statusCode = 200;
        res.setHeader("Content-Type", TYPES[match[2].split(".").pop()]);
        res.setHeader("Content-Length", statSync(file).size);
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        return createReadStream(file).pipe(res);
      }
      return send(res, 404, { error: "Not found" });
    } catch (error) {
      return send(res, 500, { error: error.message });
    }
  });
}
