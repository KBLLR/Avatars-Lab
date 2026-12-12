// AVARA Humans on Demand: dev-only build endpoint (vite dev server, 127.0.0.1).
// Runs Blender headless with hg_build_from_spec.py. User text never reaches a shell:
// the spec is validated, written to a private temp file and passed as an argv entry.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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
  child.on("error", (error) => { onLine(`spawn error: ${error.message}`); done(-1); });
  child.on("close", (code) => { if (buffer.trim()) onLine(buffer); done(code ?? -1); });
});

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function registerAvaraBuilder(middlewares, {
  root, isLocal,
  blender = process.env.AVARA_BLENDER || "/Applications/Blender.app/Contents/MacOS/Blender",
  python = process.env.AVARA_PYTHON || "python3",
}) {
  const outRoot = resolve(root, "var/hg-out");
  const schemaPath = resolve(root, "docs/skills/humans-on-demand/human-spec.schema.json");
  const builder = resolve(root, "scripts/avatars/hg_build_from_spec.py");
  const validator = resolve(root, "scripts/avatars/hg_validate_spec.py");
  let job = null;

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
  });
  const describe = async (dir) => {
    const folder = join(outRoot, dir);
    const batch = JSON.parse(await readFile(join(folder, "batch.json"), "utf8"));
    const avatar = batch.avatars?.find((row) => row.export === "pass" && row.file) ?? batch.avatars?.[0];
    if (!avatar?.file || !FILE_RE.test(avatar.file) || !existsSync(join(folder, avatar.file))) return null;
    const base = avatar.file.replace(/\.glb$/, "");
    const readJson = async (name) => { try { return JSON.parse(await readFile(join(folder, name), "utf8")); } catch { return null; } };
    const spec = await readJson(`${base}.spec.json`);
    const sidecar = await readJson(`${base}.json`);
    const thumb = existsSync(join(folder, `${base}.preview.jpg`)) ? `/api/avara/humans/${dir}/${base}.preview.jpg` : null;
    return {
      id: dir, name: spec?.name ?? base, createdAt: statSync(join(folder, "batch.json")).mtime.toISOString(),
      file: avatar.file, glb: `/api/avara/humans/${dir}/${avatar.file}`, thumbnail: thumb,
      pass: avatar.export === "pass" && sidecar?.export === "pass", gender: spec?.gender ?? null, spec,
      sha256: sidecar?.sha256 ?? null, sizeBytes: statSync(join(folder, avatar.file)).size,
      bakedTextures: Boolean(sidecar?.textures?.baked ?? spec?.export?.bakeTextures),
    };
  };

  const startBuild = async (req, res) => {
    if (job?.state === "validating" || job?.state === "running") return send(res, 409, { error: "A build is already running.", id: job.id });
    const id = `avara-${stamp()}`;
    const outDir = join(outRoot, id);
    if (existsSync(outDir)) return send(res, 409, { error: "That output folder already exists; try again in a second." });
    const current = { id, state: "validating", lines: [], lineCount: 0, startedAt: Date.now() };
    job = current;
    const push = (line) => { current.lineCount += 1; current.lines.push(line.slice(0, 400)); if (current.lines.length > MAX_LINES) current.lines.shift(); };
    const temp = await mkdtemp(join(tmpdir(), "avara-spec-"));
    const cleanup = () => rm(temp, { recursive: true, force: true });
    try {
      const body = JSON.parse(await readBody(req, 256 * 1024));
      const spec = body?.spec;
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
      current.state = "running";
      push(`Validated spec "${spec.name}"; starting Blender.`);
      const userConfig = join(temp, "blender-config");
      run(blender, [
        "-b", "--factory-startup", "-noaudio", "--python-exit-code", "1",
        "--python", builder, "--", "--spec", specPath, "--output", outDir, "--thumbnail", "--bake-textures",
      ], { cwd: root, env: { ...process.env, BLENDER_USER_CONFIG: userConfig } }, push).then(async (exit) => {
        current.code = exit;
        try { current.human = exit === 0 ? await describe(id) : null; } catch (error) { push(`describe failed: ${error.message}`); }
        current.state = exit === 0 && current.human ? "done" : "failed";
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
      if (url.pathname === "/build" && method === "GET") return send(res, 200, job ? view(job) : { state: "idle" });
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
      const match = /^\/humans\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (match && method === "GET" && DIR_RE.test(match[1]) && FILE_RE.test(match[2])) {
        const file = join(outRoot, match[1], match[2]);
        if (!existsSync(file)) return send(res, 404, { error: "Not found" });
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
