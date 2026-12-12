import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAvaraBuilder } from "../../scripts/avatars/avara-builder.mjs";
import { warehouseHumans } from "../../scripts/avatars/avara-warehouse-assets.mjs";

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
