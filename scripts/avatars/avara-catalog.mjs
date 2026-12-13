// The spec schema defines what the builder accepts. Never expose a filesystem browser.
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

export async function localFile(root, key) {
  const file = resolve(root, key);
  if (!file.startsWith(root + sep) || await realpath(file).catch(() => null) !== file) return null;
  return (await stat(file)).isFile() ? file : null;
}

export async function installedPreviews(folder, schema) {
  const files = new Map(), items = [];
  const root = await realpath(folder).catch(() => null);
  if (!root) return { files, items };
  const add = async (group, gender, value, asset = value) => {
    if (!value || !await localFile(root, asset)) return;
    const file = await localFile(root, asset.replace(/\.[^.]+$/, ".jpg"));
    if (!file) return;
    const id = createHash("sha256").update(asset).digest("hex");
    files.set(id, file);
    const label = value.split("/").pop().replace(/\.[^.]+$/, "").replace(/^HG_/, "").replace(/_(Male|Female)$/i, "").replaceAll("_", " ");
    items.push({ id, group, gender, label, value });
  };
  for (const rule of schema.allOf) {
    const gender = rule.if.properties.gender.const;
    const p = rule.then.properties;
    for (const [group, field] of [
      ["basePreset", p.basePreset], ["hair.head.style", p.hair?.properties.head?.properties.style],
      ["hair.faceHair.style", p.hair?.properties.faceHair?.properties?.style],
      ["clothing.outfit.item", p.clothing?.properties.outfit?.properties.item],
      ["clothing.footwear.item", p.clothing?.properties.footwear?.properties.item],
      ["skin.texture", p.skin?.properties.texture],
    ]) {
      for (const value of field?.enum ?? []) {
        await add(group, gender, value, group === "skin.texture" ? `textures/${gender}/Default 4K/${value}.png` : value);
      }
    }
  }
  for (const value of schema.properties.clothing.properties.outfit.properties.pattern.enum)
    await add("clothing.outfit.pattern", null, value);
  for (const kind of ["pose", "expression"])
    for (const value of schema.properties[kind].enum) await add(kind, null, value);
  return { files, items };
}

// Return structured vocabulary only. Keep the skill's instructions and paths on the server.
export async function namingPalette(dir) {
  const rules = JSON.parse(await readFile(join(dir, "name-rules.json"), "utf8"));
  const text = await readFile(join(dir, "inspiration-sources.md"), "utf8");
  const crew = rules.must_nots.find(line => line.includes("protected core crew"))?.split(": ")[1];
  const themes = text.split(/^## /m).slice(1).map(section => ({
    title: section.split("\n")[0].trim(),
    words: section.match(/^- Keywords: (.+)/m)?.[1].replace(/\.$/, "").split(", ") ?? [],
  })).filter(item => item.words.length >= 5);
  if (!crew || !themes.length) throw new Error("Missing naming vocabulary");
  return { protectedNames: crew.replace(/\.$/, "").split(", "), themes };
}
