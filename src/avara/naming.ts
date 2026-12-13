import type { Spec } from "./spec";

export interface Palette {
  protectedNames: string[];
  themes: { title: string; words: string[] }[];
}

const normalize = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");

// Use the locally installed character-naming skill and the actual recipe.
// No private images, model calls or catalog writes are needed.
export function proposeNames(palette: Palette, spec: Spec, existing: string[], selected = "") {
  const { hair, clothing, basePreset, eyes } = spec;
  const evidence = JSON.stringify({ hair, clothing, basePreset, eyes });
  const auto = /sport|outdoor|hike/i.test(evidence) ? "Explorers" :
    /bomber|street|punk|mohawk/i.test(evidence) ? "Neon" :
    /workwear|overall|utility/i.test(evidence) ? "Utility" : "Editorial";
  const theme = palette.themes.find(t => selected ? t.title === selected : t.title.includes(auto)) ?? palette.themes[0];
  const taken = new Set([...existing, ...palette.protectedNames].map(normalize));
  const usable = theme.words.filter(word => /^[A-Z][a-zA-Z0-9-]*$/.test(word) && !taken.has(normalize(word)));
  const hash = [...evidence].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 0);
  const names: string[] = [];
  for (let offset = 1; offset < usable.length && names.length < 8; offset++) {
    for (let i = 0; i < usable.length && names.length < 8; i++) {
      const j = (hash + i) % usable.length;
      const name = usable[j] + " " + usable[(j + offset) % usable.length];
      if (!taken.has(normalize(name))) {
        names.push(name);
        taken.add(normalize(name));
      }
    }
  }
  return { names, tone: theme.title };
}
