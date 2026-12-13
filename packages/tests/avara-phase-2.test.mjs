import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAvaraBuilder } from "../../scripts/avatars/avara-builder.mjs";
import { warehouseHumans } from "../../scripts/avatars/avara-warehouse-assets.mjs";

test("gallery deletion moves only a local build and retires its private asset URLs", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "avara-gallery-")));
  const builds = join(root, "var/hg-out");
  const id = "avara-20261213-010000";
  const folder = join(builds, id);
  await mkdir(folder, { recursive: true });
  await symlink(join(process.cwd(), "docs"), join(root, "docs"));
  const alias = "avara-20261213-010001";
  await symlink(folder, join(builds, alias));
  const avatar = { export: "pass", file: "human.glb" };
  await writeFile(join(folder, "batch.json"), JSON.stringify({ avatars: [avatar] }));
  await writeFile(join(folder, "human.spec.json"), JSON.stringify({ gender: "male", name: "Test", specVersion: "1.0" }));
  await writeFile(join(folder, "human.glb"), "private");
  let handler;
  registerAvaraBuilder({ use: (_path, fn) => { handler = fn; } }, { root, isLocal: () => true });
  const server = createServer((req, res) => void handler(req, res));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const url = origin + "/humans/";
  const remove = (name, from = origin) => fetch(url + name, { method: "DELETE", headers: { origin: from } });
  try {
    assert.equal((await remove(id, "https://example.org")).status, 403);
    assert.equal((await remove(alias)).status, 404);
    assert.equal((await remove("avatar-labs-human-" + id)).status, 404);
    assert.equal((await fetch(url + id + "/human.glb")).status, 200);
    assert.equal((await remove(id)).status, 200);
    assert.equal((await remove(id)).status, 404);
    assert.equal((await fetch(url + id + "/human.glb")).status, 404);
    const deleted = (await readdir(builds)).find(name => name.startsWith(".deleted-" + id));
    assert.equal(await readFile(join(builds, deleted, "human.glb"), "utf8"), "private");
  } finally { server.close(); }
});

test("warehouse discovery accepts a verified local sidecar and rejects a hash mismatch", async () => {
  const root = await mkdtemp(join(tmpdir(), "avara-warehouse-test-"));
  const id = "avara-20261212-120000";
  const folder = join(root, "humans-on-demand", id);
  await mkdir(folder, { recursive: true });
  const bytes = Buffer.from("glTF test fixture");
  const metadata = { version: 1, id, spec: { name: "Fixture", gender: "female", specVersion: 1 },
    rangesVersion: 1, report: { export: "pass" }, file: "human.glb", thumbnail: null,
    warehouseId: "avatar-labs-human-" + id, sha256: createHash("sha256").update(bytes).digest("hex") };
  await writeFile(join(folder, "human.glb"), bytes);
  await writeFile(join(folder, "human.json"), JSON.stringify(metadata));
  assert.equal(warehouseHumans(root)[0].entry.source, "warehouse");
  await writeFile(join(folder, "human.glb"), "glTF different fixture");
  assert.deepEqual(warehouseHumans(root), []);
});

test("cancel terminates the owned child and reports a terminal cancelled state", async () => {
  let handler;
  // A fake Blender wrapper holds long enough to make cancellation deterministic.
  const folder = await mkdtemp(join(tmpdir(), "avara-build-test-"));
  const fake = join(folder, "blender");
  await writeFile(fake, "#!/bin/sh\nexec /bin/sleep 30\n", { mode: 0o700 });
  registerAvaraBuilder({ use: (_path, fn) => { handler = fn; } }, {
    root: process.cwd(), isLocal: () => true, python: "/usr/bin/true", blender: fake,
  });
  const server = createServer((req, res) => void handler(req, res));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}/build`;
  const post = (url, body) => fetch(url, { method: "POST", body: JSON.stringify(body) });
  try {
    const started = await (await post(base, { spec: { name: "Fixture" } })).json();
    assert.equal(started.state, "running");
    const cancelled = await post(base + "/cancel", { id: started.id });
    assert.equal(cancelled.status, 202);
    let status;
    for (let i = 0; i < 30; i++) {
      status = await (await fetch(base)).json();
      if (status.state === "cancelled") break;
      await new Promise((ok) => setTimeout(ok, 30));
    }
    assert.equal(status.state, "cancelled");
  } finally { server.close(); }
});
