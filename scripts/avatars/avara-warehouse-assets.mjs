import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

const schema = JSON.parse(readFileSync(new URL("../../docs/skills/humans-on-demand/human-build.schema.json", import.meta.url)));

export function validHumanBuild(value) {
  if (!value || typeof value !== "object" || Object.keys(value).some((key) => !schema.required.includes(key))) return false;
  return schema.required.every((key) => {
    const rule = schema.properties[key];
    const field = value[key];
    if ("const" in rule) return field === rule.const;
    if (field === null) return Array.isArray(rule.type) && rule.type.includes("null");
    if (rule.pattern) return typeof field === "string" && new RegExp(rule.pattern).test(field);
    if (rule.type === "integer") return Number.isInteger(field) && field >= rule.minimum;
    return field && typeof field === "object" && !Array.isArray(field) &&
      rule.required.every((name) => Object.hasOwn(field, name));
  }) && value.report.export === "pass" &&
    ["female", "male"].includes(value.spec.gender) && typeof value.spec.name === "string" &&
    (value.warehouseId === null || value.warehouseId === "avatar-labs-human-" + value.id);
}

export function warehouseHumans(assetRoot) {
  if (!assetRoot) return [];
  let library;
  try { library = realpathSync(join(assetRoot, "humans-on-demand")); } catch { return []; }
  return readdirSync(library, { withFileTypes: true }).filter((dir) => dir.isDirectory()).flatMap(({ name }) => {
    try {
      const folder = join(library, name);
      const sidecar = realpathSync(join(folder, "human.json"));
      if (!sidecar.startsWith(folder + sep)) return [];
      const human = JSON.parse(readFileSync(sidecar, "utf8"));
      if (!validHumanBuild(human) || human.id !== name || !human.warehouseId || !human.sha256) return [];
      const path = realpathSync(join(folder, human.file));
      if (!path.startsWith(folder + sep)) return [];
      const bytes = readFileSync(path);
      if (bytes.subarray(0, 4).toString() !== "glTF" || createHash("sha256").update(bytes).digest("hex") !== human.sha256) return [];
      return [{ path, human, entry: {
        id: human.warehouseId, file: human.id + ".glb", display_name: human.spec.name,
        body: human.spec.gender === "male" ? "M" : "F", source: "warehouse", warehouseId: human.warehouseId,
      } }];
    } catch { return []; }
  });
}
