import { warehouseHumans } from "./scripts/avatars/avara-warehouse-assets.mjs";
import { registerMuseTalkChat } from "./scripts/musetalk/live-chat.mjs";
import { registerAvaraBuilder } from "./scripts/avatars/avara-builder.mjs";
import { defineConfig, loadEnv } from "vite";
import { basename, dirname, extname, relative, resolve, sep } from "node:path";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";

const root = process.cwd();
const findRepoRoot = (dir) => {
  let curr = dir;
  while (curr && curr !== "/") {
    if (existsSync(resolve(curr, "core-x")) && existsSync(resolve(curr, "houses"))) return curr;
    curr = resolve(curr, "..");
  }
  return resolve(dir, "../..");
};
const repoRoot = findRepoRoot(root);

const avatarLabsPort = Number(
  process.env.AVATAR_LABS_VITE_PORT || process.env.AVATAR_LABS_DEV_PORT || 5185,
);
const corexGatewayUrl = (
  process.env.COREX_GATEWAY_URL || process.env.VITE_COREX_GATEWAY_URL || "http://127.0.0.1:8090"
).replace(/\/$/, "");
const corexMotionUrl = (
  process.env.AVATAR_LABS_MOTION_API_URL ||
  process.env.VITE_AVATAR_LABS_MOTION_API_URL ||
  "http://127.0.0.1:8104"
).replace(/\/$/, "");
const riggingPortalUrl = (
  process.env.RIGGING_PORTAL_URL ||
  process.env.VITE_RIGGING_PORTAL_URL ||
  "http://127.0.0.1:5188"
).replace(/\/$/, "");

const speechStageGateway = () => {
  let configured = process.env.AVATAR_LABS_SPEECH_STAGE_HERETIC_GATEWAY_URL;
  if (!configured) {
    const topologyPath = resolve(repoRoot, "core-x/config/runtime-topology.json");
    if (existsSync(topologyPath)) {
      const { explicit_targets: targets } = JSON.parse(readFileSync(topologyPath, "utf8"));
      const health = targets?.find(({ id }) => id === "speech-stage-heretic")?.health_url;
      if (health) configured = new URL(health).origin;
    }
  }
  if (!configured) return null;
  const url = new URL(configured);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.pathname !== "/" || url.search || url.hash || url.username || url.password ||
      url.port === "8090" || url.port === new URL(corexGatewayUrl).port || Number(url.port) === avatarLabsPort) {
    throw new Error("The Speech Stage Heretic Gateway must use a separate loopback HTTP port.");
  }
  return url.origin;
};
const hereticGatewayUrl = speechStageGateway();

const speechSourcesUrl = new URL(process.env.COREX_UI_API_URL || "http://127.0.0.1:5201");
if (speechSourcesUrl.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(speechSourcesUrl.hostname) ||
    speechSourcesUrl.username || speechSourcesUrl.password || speechSourcesUrl.pathname !== "/" ||
    speechSourcesUrl.search || speechSourcesUrl.hash) {
  throw new Error("Speech Stage sources require a loopback Core-X UI API.");
}

function isLocalStageRequest(req, method) {
  const host = req.headers.host ?? "";
  return req.method === method && req.socket.remoteAddress === "127.0.0.1" &&
    /^127\.0\.0\.1(?::\d+)?$/.test(host) && req.headers["sec-fetch-site"] !== "cross-site" &&
    (!req.headers.origin || req.headers.origin === `http://${host}`);
}

const createApiProxy = () => ({
  "^/api/speech-stage/sources/(?:web$|papers(?:\\?|$))": {
    target: speechSourcesUrl.origin,
    changeOrigin: true,
    rewrite: (path) => path.startsWith("/api/speech-stage/sources/papers")
      ? path.replace("/api/speech-stage/sources/papers", "/api/research/papers")
      : "/api/search/web",
    bypass(req) {
      if (!isLocalStageRequest(req, req.url?.endsWith("/web") ? "POST" : "GET")) return false;
    },
  },
  ...(hereticGatewayUrl && {
    "^/api/speech-stage/heretic/(?:health|v1/responses/resident)$": {
      target: hereticGatewayUrl,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/speech-stage\/heretic/, ""),
      bypass(req) {
        if (!isLocalStageRequest(req, req.url?.endsWith("/health") ? "GET" : "POST")) return false;
      },
    },
  }),
  "/api/audio": {
    target: corexGatewayUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/audio/, ""),
  },
  "/api/llm": {
    target: corexGatewayUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/llm/, ""),
  },
  "/api/said": {
    target: corexGatewayUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/said/, ""),
  },
  "/api/mflux": {
    target: corexGatewayUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/mflux/, ""),
  },
  "/api/motion": {
    target: corexMotionUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/motion/, ""),
    configure(proxy) {
      proxy.on("error", (_err, req, res) => {
        if (!res || res.headersSent) return;
        const isHealth = typeof req?.url === "string" && req.url.endsWith("/health");
        res.writeHead(isHealth ? 200 : 503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            status: "offline",
            service: "motion2mixamorig",
            port: 8104,
            detail: "Motion service (:8104) is offline. Start core-x/scripts/motion_service.py.",
          }),
        );
      });
    },
  },
  "/api/rigging-portal": {
    target: riggingPortalUrl,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/rigging-portal/, ""),
    configure(proxy) {
      proxy.on("error", (_err, _req, res) => {
        if (!res || res.headersSent) return;
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            offline: true,
            service: "rigging-portal",
            port: 5188,
            detail: "Rigging Portal (:5188) is offline.",
          }),
        );
      });
    },
  },
});

const COREX_PUBLIC = resolve(
  process.env.AVATAR_LABS_COREX_PUBLIC_ROOT || resolve(repoRoot, "core-x/ui/public"),
);
const PERFORMANCE_ANIMATION_ROOT = resolve(
  process.env.AVATAR_LABS_ANIMATION_ROOT ||
    resolve(repoRoot, "houses/rigging-portal/public/animation-library/fbx"),
);
const PERFORMANCE_ANIMATION_MANIFEST = resolve(
  repoRoot,
  "houses/rigging-portal/public/animation-library/manifest.json",
);
const RIGGING_PORTAL_STAGING_ROOT = resolve(
  repoRoot,
  "houses/rigging-portal/staging/rigged",
);
const RPM_ANIMATION_ROOT = resolve(
  process.env.AVATAR_LABS_RPM_ANIMATION_ROOT ||
    resolve(repoRoot, "houses/project-anja/frontend/anjadesk/public/assets/animations/mixamo"),
);
const MEDIAPIPE_WASM_ROOT = resolve(root, "node_modules/@mediapipe/tasks-vision/wasm");
const MEDIAPIPE_MODEL_ROOT = resolve(
  process.env.AVATAR_LABS_MEDIAPIPE_MODEL_ROOT ||
    resolve(repoRoot, "warehouse/var/cache/objects/avatar-labs/intake-2026-05-05/public/mediapipe"),
);
const MOTION_PROOF_ROOT = resolve(root, "public/motion-proof");
const VAR_MOTION_ROOT = resolve(repoRoot, "var/motion-proof");

const contentTypes = {
  ".bin": "application/octet-stream",
  ".exr": "image/x-exr",
  ".fbx": "application/octet-stream",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".hdr": "image/vnd.radiance",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ktx2": "image/ktx2",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".task": "application/octet-stream",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

const registerStaticRoot = (middlewares, route, staticRoot, selectPath = null) => {
  middlewares.use(route, (req, res, next) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    } catch {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "invalid_asset_path", route }));
      return;
    }
    if (selectPath) {
      urlPath = selectPath(req, urlPath);
      if (!urlPath) {
        res.writeHead(404).end();
        return;
      }
    }
    const filePath = resolve(staticRoot, `.${urlPath}`);
    const relativePath = relative(staticRoot, filePath);
    const isContained = relativePath !== ".." && !relativePath.startsWith(`..${sep}`);
    if (!isContained || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "asset_not_found", route, path: urlPath }));
      return;
    }
    const stats = statSync(filePath);
    res.setHeader("Content-Type", contentTypes[extname(filePath).toLowerCase()] || "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-cache");
    const range = typeof req.headers.range === "string"
      ? req.headers.range.match(/^bytes=(\d+)-(\d*)$/)
      : null;
    if (range) {
      const start = Math.min(Number(range[1]), stats.size - 1);
      const requestedEnd = range[2] ? Number(range[2]) : stats.size - 1;
      const end = Math.max(start, Math.min(requestedEnd, stats.size - 1));
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${stats.size}`);
      res.setHeader("Content-Length", end - start + 1);
      createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
    res.setHeader("Content-Length", stats.size);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  });
};

const listFiles = (directory, extension) => {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return listFiles(path, extension);
    return entry.isFile() && extname(entry.name).toLowerCase() === extension ? [path] : [];
  });
};

const slugify = (value) => value
  .toLowerCase()
  .replace(/\.[^.]+$/, "")
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "");

const titleize = (value) => value
  .replace(/\.[^.]+$/, "")
  .replace(/[_-]+/g, " ")
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

const classifyAnimation = (value) => {
  const name = value.toLowerCase();
  if (/idle|sitting/.test(name)) return "idle";
  if (/dance|dancing|salsa|soul|shuffl|maraschino/.test(name)) return "dance";
  if (/walk|run|sprint|jump|fall|land|pacing|crouch/.test(name)) return "locomotion";
  if (/talk|phone|wave|argu|yell/.test(name)) return "gesture";
  return "action";
};

const estimateAnimationDuration = (category, name) => {
  if (category === "dance") return 8_000;
  if (category === "idle") return 6_000;
  if (category === "locomotion") return /jump|fall|land/i.test(name) ? 2_800 : 4_500;
  return 3_500;
};

const encodeAssetPath = (value) => value.split("/").map(encodeURIComponent).join("/");

const buildAnimationCatalog = () => {
  const manifestByFile = new Map();
  if (existsSync(PERFORMANCE_ANIMATION_MANIFEST)) {
    try {
      const parsed = JSON.parse(readFileSync(PERFORMANCE_ANIMATION_MANIFEST, "utf8"));
      for (const motion of parsed.motions || []) {
        if (motion?.canonicalFile) {
          manifestByFile.set(motion.canonicalFile, motion);
        }
      }
    } catch {
      // Ignore malformed manifest fallback
    }
  }

  const curated = listFiles(PERFORMANCE_ANIMATION_ROOT, ".fbx").map((file) => {
    const filename = basename(file);
    const meta = manifestByFile.get(filename);
    const category = classifyAnimation(filename);
    const rig = filename.includes("_rpm_")
      ? "rpm"
      : filename.includes("_mixamo_")
        ? "mixamo"
        : "humanoid";
    const defaultLabel = titleize(filename)
      .replace(/\b(Humanoid|Mixamo|Rpm)\b/g, "")
      .replace(/\s+\d+$/, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    const label = meta?.label || defaultLabel;
    const origin = meta?.origin || "curated";
    const extraTags = Array.isArray(meta?.tags) ? meta.tags : [];
    const tags = Array.from(new Set([category, rig, "curated", "normalized", origin, ...extraTags]));
    return {
      id: `curated:${slugify(filename)}`,
      label,
      url: `/performance-assets/animations/${encodeURIComponent(filename)}`,
      durationMs: estimateAnimationDuration(category, filename),
      loop: ["dance", "idle", "locomotion"].includes(category),
      category,
      source: origin === "m2mr" ? "m2mr-capture" : "rigging-portal-curated",
      origin,
      rig,
      body: "any",
      tags,
    };
  });

  const rpm = listFiles(RPM_ANIMATION_ROOT, ".fbx").map((file) => {
    const path = relative(RPM_ANIMATION_ROOT, file).split(sep).join("/");
    const filename = basename(file);
    const body = path.startsWith("feminine/") ? "F" : path.startsWith("masculine/") ? "M" : "any";
    const category = classifyAnimation(filename);
    return {
      id: `rpm:${body.toLowerCase()}:${slugify(filename)}`,
      label: titleize(filename).replace(/\s+(\d+)$/, " $1"),
      url: `/performance-assets/rpm/${encodeAssetPath(path)}`,
      durationMs: estimateAnimationDuration(category, filename),
      loop: ["dance", "idle", "locomotion", "gesture"].includes(category),
      category,
      source: "ready-player-me",
      rig: "rpm",
      body,
      tags: [category, "rpm", body === "F" ? "feminine" : body === "M" ? "masculine" : "unisex"],
    };
  });

  const categoryRank = new Map(["idle", "dance", "locomotion", "gesture", "action"].map((value, index) => [value, index]));
  const animations = [...curated, ...rpm].sort((a, b) =>
    (categoryRank.get(a.category) ?? 99) - (categoryRank.get(b.category) ?? 99) || a.label.localeCompare(b.label),
  );
  return {
    schema: "avatar-labs.animation-catalog.v1",
    generatedAt: new Date().toISOString(),
    animations,
    summary: {
      total: animations.length,
      curated: curated.length,
      rpm: rpm.length,
      available: {
        curated: existsSync(PERFORMANCE_ANIMATION_ROOT),
        rpm: existsSync(RPM_ANIMATION_ROOT),
      },
    },
  };
};

const registerAnimationCatalog = (middlewares) => {
  middlewares.use("/performance-assets/catalog.json", (_req, res) => {
    const payload = buildAnimationCatalog();
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.end(JSON.stringify(payload));
  });
};

const registerHealthCheck = (middlewares) => {
  middlewares.use("/health", (_req, res) => {
    const catalog = buildAnimationCatalog();
    const manifestExists = existsSync(resolve(root, "public/avatars/runtime-manifest.json"));
    const brunetteExists = existsSync(resolve(root, "public/avatars/brunette.glb"));
    const northernSoulExists = existsSync(resolve(PERFORMANCE_ANIMATION_ROOT, "dance_mixamo_northern_soul_01.fbx"));

    const assetsReady = manifestExists && brunetteExists && northernSoulExists;
    const ok = assetsReady && catalog.animations.length > 0;

    const payload = {
      status: ok ? "healthy" : "degraded",
      house_id: "avatar-labs",
      version: "0.2.0",
      deployment: "houses/avatar-labs-v0.2.0",
      assets: {
        runtime_manifest: manifestExists,
        character_brunette: brunetteExists,
        animation_northern_soul: northernSoulExists,
        animation_catalog_count: catalog.animations.length,
      },
      ready: ok,
    };
    res.statusCode = ok ? 200 : 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.end(JSON.stringify(payload));
  });
};

const isLocalReviewRequest = (req) =>
  req.socket.remoteAddress === "127.0.0.1" &&
  /^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host ?? "") &&
  ["GET", "HEAD"].includes(req.method) &&
  req.headers["sec-fetch-site"] !== "cross-site";

const registerPortraitReview = (middlewares, mode) => {
  const key = "AVATAR_LABS_PORTRAIT_REVIEW_ROOT";
  const configured = process.env[key] ?? loadEnv(mode, root, key)[key];
  if (!configured) return;
  const reviewRoot = resolve(configured);
  const catalogPath = "/review.json";
  let entries;
  try {
    entries = JSON.parse(readFileSync(resolve(reviewRoot, "review.json"), "utf8"));
  } catch {
    return;
  }
  if (!Array.isArray(entries)) return;
  const paths = new Set([catalogPath]);
  for (const entry of entries) {
    if (typeof entry?.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(entry.id)) continue;
    paths.add(`/${entry.id}-driver.mp4`);
    paths.add(`/${entry.id}-render.mp4`);
  }
  registerStaticRoot(middlewares, "/portrait-review", reviewRoot, (req, path) =>
    isLocalReviewRequest(req) && paths.has(path) ? path : null);
};

const registerB3Preview = (middlewares, mode) => {
  const key = "AVATAR_LABS_B3_RESEARCH_ROOT";
  const researchRoot = process.env[key] ?? loadEnv(mode, root, key)[key];
  if (!researchRoot) return;
  const clips = new Map([
    ["/driving.mp4", "/inputs/kbllr/b3-driving.mp4"],
    ["/talking.mp4", "/runs/P-B3-hit1/output.mp4"],
  ]);
  registerStaticRoot(middlewares, "/b3-preview", resolve(researchRoot), (req, path) => {
    if (!isLocalReviewRequest(req)) return null;
    return clips.get(path);
  });
};

const registerClaireRig = (middlewares, mode) => {
  const key = "AVATAR_LABS_CLAIRE_ROSALIA_GLB";
  const configured = process.env[key] ?? loadEnv(mode, root, key)[key];
  if (!configured || extname(configured).toLowerCase() !== ".glb") return;
  const file = resolve(configured);
  registerStaticRoot(middlewares, "/claire-rig", dirname(file), (req, path) =>
    isLocalReviewRequest(req) && path === "/rosalia.glb" ? `/${basename(file)}` : null);
};

// Large canonical binaries stay in their owning surfaces. Avatar Labs exposes
// read-only local bridges in dev/preview rather than copying them into this repo.
const registerSpeechBackdropThumbnails = (middlewares) => {
  middlewares.use("/api/speech-stage/backdrop-thumbnail", async (req, res) => {
    const id = /^\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu.exec(req.url ?? "")?.[1];
    if (!isLocalStageRequest(req, "GET") || !id) return res.writeHead(404).end();
    try {
      const upstream = await fetch(`https://api.openverse.org/v1/images/${id}/thumb/`, {
        redirect: "error", signal: AbortSignal.timeout(8000),
      });
      const type = (upstream.headers.get("content-type") ?? "").split(";")[0];
      if (!upstream.ok || !upstream.body || !/^image\/(?:jpeg|png|webp|gif|avif)$/u.test(type)) {
        await upstream.body?.cancel();
        return res.writeHead(upstream.status === 404 ? 404 : 502).end();
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of upstream.body) {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) return res.writeHead(502).end();
        chunks.push(chunk);
      }
      return res.writeHead(200, {
        "Content-Type": type, "Content-Length": size, "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      }).end(Buffer.concat(chunks));
    } catch {
      if (!res.destroyed) res.writeHead(502).end();
    }
  });
};

const ecosystemAssetsPlugin = () => ({
  name: "ecosystem-assets",
  configureServer(server) {
    registerHealthCheck(server.middlewares);
    // Dev only: AVARA Humans on Demand builds (Blender headless) and private var/hg-out/avara-* reads.
    registerAvaraBuilder(server.middlewares, { root, repoRoot, isLocal: isLocalStageRequest });
    const privateHumans = new Map(warehouseHumans(process.env.AVATAR_LABS_ASSET_ROOT)
      .map(({ entry, path }) => [`/avatars/${entry.file}`, path]));
    server.middlewares.use((req, res, next) => {
      const asset = privateHumans.get(req.url?.split("?")[0]);
      if (!asset) return next();
      if (!["GET", "HEAD"].includes(req.method) || !isLocalStageRequest(req, req.method)) return res.writeHead(404).end();
      res.setHeader("Content-Type", "model/gltf-binary");
      res.setHeader("Cache-Control", "private, no-store");
      if (req.method === "HEAD") return res.end();
      createReadStream(asset).on("error", () => res.destroy()).pipe(res);
    });
    registerSpeechBackdropThumbnails(server.middlewares);
    registerB3Preview(server.middlewares, server.config.mode);
    registerClaireRig(server.middlewares, server.config.mode);
    const stopMuseTalkChat = registerMuseTalkChat(server.middlewares, {
      env: (key) => process.env[key] ?? loadEnv(server.config.mode, root, key)[key],
      gateway: corexGatewayUrl,
      modelRoot: MEDIAPIPE_MODEL_ROOT,
      runnerSource: resolve(root, "research/musetalk-mlx"),
      serveStatic: registerStaticRoot,
    });
    server.httpServer?.once("close", stopMuseTalkChat);
    registerPortraitReview(server.middlewares, server.config.mode);
    registerAnimationCatalog(server.middlewares);
    registerStaticRoot(server.middlewares, "/corex-assets", COREX_PUBLIC);
    registerStaticRoot(
      server.middlewares,
      "/performance-assets/animations",
      PERFORMANCE_ANIMATION_ROOT,
    );
    registerStaticRoot(server.middlewares, "/performance-assets/rpm", RPM_ANIMATION_ROOT);
    registerStaticRoot(server.middlewares, "/rigging-portal-assets/characters", RIGGING_PORTAL_STAGING_ROOT);
    registerStaticRoot(server.middlewares, "/facial-assets/mediapipe/wasm", MEDIAPIPE_WASM_ROOT);
    registerStaticRoot(server.middlewares, "/facial-assets/mediapipe", MEDIAPIPE_MODEL_ROOT);
    registerStaticRoot(server.middlewares, "/motion-proof", MOTION_PROOF_ROOT);
    registerStaticRoot(server.middlewares, "/var/motion-proof", VAR_MOTION_ROOT);
  },
  configurePreviewServer(server) {
    registerHealthCheck(server.middlewares);
    registerSpeechBackdropThumbnails(server.middlewares);
    registerB3Preview(server.middlewares, server.config.mode);
    registerClaireRig(server.middlewares, server.config.mode);
    const stopMuseTalkChat = registerMuseTalkChat(server.middlewares, {
      env: (key) => process.env[key] ?? loadEnv(server.config.mode, root, key)[key],
      gateway: corexGatewayUrl,
      modelRoot: MEDIAPIPE_MODEL_ROOT,
      runnerSource: resolve(root, "research/musetalk-mlx"),
      serveStatic: registerStaticRoot,
    });
    server.httpServer?.once("close", stopMuseTalkChat);
    registerPortraitReview(server.middlewares, server.config.mode);
    registerAnimationCatalog(server.middlewares);
    registerStaticRoot(server.middlewares, "/corex-assets", COREX_PUBLIC);
    registerStaticRoot(
      server.middlewares,
      "/performance-assets/animations",
      PERFORMANCE_ANIMATION_ROOT,
    );
    registerStaticRoot(server.middlewares, "/performance-assets/rpm", RPM_ANIMATION_ROOT);
    registerStaticRoot(server.middlewares, "/rigging-portal-assets/characters", RIGGING_PORTAL_STAGING_ROOT);
    registerStaticRoot(server.middlewares, "/facial-assets/mediapipe/wasm", MEDIAPIPE_WASM_ROOT);
    registerStaticRoot(server.middlewares, "/facial-assets/mediapipe", MEDIAPIPE_MODEL_ROOT);
    registerStaticRoot(server.middlewares, "/motion-proof", MOTION_PROOF_ROOT);
    registerStaticRoot(server.middlewares, "/var/motion-proof", VAR_MOTION_ROOT);
  },
});

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: avatarLabsPort,
    strictPort: true,
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**", "**/var/hg-out/**"],
    },
    proxy: createApiProxy(),
  },
  plugins: [ecosystemAssetsPlugin()],
  resolve: {
    alias: {
      "lipsync-en.mjs": resolve(
        root,
        "node_modules/@met4citizen/talkinghead/modules/lipsync-en.mjs"
      ),
      "lipsync-fi.mjs": resolve(
        root,
        "node_modules/@met4citizen/talkinghead/modules/lipsync-fi.mjs"
      ),
      "lipsync-lt.mjs": resolve(
        root,
        "node_modules/@met4citizen/talkinghead/modules/lipsync-lt.mjs"
      ),
    },
  },
  preview: {
    host: "127.0.0.1",
    port: avatarLabsPort,
    strictPort: true,
    proxy: createApiProxy(),
  },
  assetsInclude: ["**/*.glb", "**/*.bin", "**/*.wav"],
  optimizeDeps: {
    exclude: [
      "@met4citizen/talkinghead",
      "lipsync-en",
      "lipsync-fi",
      "lipsync-lt",
      "lipsync-en.mjs",
      "lipsync-fi.mjs",
      "lipsync-lt.mjs",
      "@met4citizen/talkinghead/modules/lipsync-en.mjs",
      "@met4citizen/talkinghead/modules/lipsync-fi.mjs",
      "@met4citizen/talkinghead/modules/lipsync-lt.mjs",
    ],
  },
  build: {
    rolldownOptions: {
      input: {
        main: resolve(root, "index.html"),
        headaudio: resolve(root, "head-audio.html"),
        "gemma-avatar": resolve(root, "gemma-avatar.html"),
        "speech-stage": resolve(root, "speech-stage.html"),
        "corex-head": resolve(root, "corex-head.html"),
        e2e: resolve(root, "e2e.html"),
        conversation: resolve(root, "mlx-conversation.html"),
        stage: resolve(root, "stage.html"),
        "hg-harness": resolve(root, "hg-harness.html"),
        "engine-lab": resolve(root, "engine-lab.html"),
        "character-gallery": resolve(root, "gallery.html"),
        "multi-modal": resolve(root, "multi-modal.html"),
        "gestures-lab": resolve(root, "gestures-lab.html"),
        "mocap-lab": resolve(root, "mocap-lab.html"),
        "said-face": resolve(root, "said-face.html"),
        audio2face: resolve(root, "audio2face.html"),
        musetalk: resolve(root, "musetalk.html"),
        "musetalk-chat": resolve(root, "musetalk-chat.html"),
        "talking-portrait": resolve(root, "talking-portrait.html"),
        "face-mirror": resolve(root, "face-mirror.html"),
        "dance-studio": resolve(root, "dance-studio.html"),
        info: resolve(root, "info.html"),
        settings: resolve(root, "settings.html"),
      },
    },
  },
});
