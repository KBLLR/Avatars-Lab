import vocabularyJson from "../../docs/skills/humans-on-demand/vocabulary.json";
import schemaJson from "../../docs/skills/humans-on-demand/human-spec.schema.json";
import rangesJson from "../../docs/skills/humans-on-demand/ranges.json";

export type Gender = "female" | "male";
export type Spec = { specVersion: "1.0"; name: string; gender: Gender; [key: string]: unknown };
export interface VocabEntry {
  id: string; category: string; phrases: string[]; genders: Gender[]; scales?: boolean;
  set?: Record<string, unknown>; setByGender?: Partial<Record<Gender, Record<string, unknown>>>; note?: string;
}
export interface Option { id: string; label: string }

const vocabulary = vocabularyJson as unknown as { entries: VocabEntry[]; intensity: Record<string, number>; unsupported: string[] };
export const ENTRIES = vocabulary.entries;
export const UNSUPPORTED = vocabulary.unsupported;
const schema = schemaJson as unknown as Record<string, unknown>;
const byId = new Map(ENTRIES.map((entry) => [entry.id, entry]));
export const entryById = (id: string) => byId.get(id);

// Calibrated safe ranges (hg_range_sweep.py contact sheets). The builder clamps the same way.
type RangeRow = { key: string; gender: Gender; safeMin: number; safeMax: number };
const ranges = rangesJson as unknown as { keys: RangeRow[]; age: { safeMin: number; safeMax: number }; heightCm: { safeMin: number; safeMax: number } };
const SAFE = new Map(ranges.keys.map((row) => [row.gender + "|" + row.key, row] as const));
export const safeRange = (gender: Gender, key: string) => SAFE.get(gender + "|" + key);
export const SAFE_LIMITS = { age: ranges.age, heightCm: ranges.heightCm };

/** Clamp body/face keys, age and height into the safe range for the spec's gender. Mutates; returns notes. */
export function clampSpec(spec: Spec): string[] {
  const notes: string[] = [];
  const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
  for (const group of ["body", "face"]) {
    const values = spec[group];
    if (!isObject(values)) continue;
    for (const [key, value] of Object.entries(values)) {
      const row = safeRange(spec.gender, key);
      if (!row || typeof value !== "number") continue;
      const safe = clamp(value, row.safeMin, row.safeMax);
      if (safe !== value) { values[key] = safe; notes.push(group + "." + key + " " + value + " -> " + safe); }
    }
  }
  const age = spec.age, height = spec.height;
  if (isObject(age) && typeof age.years === "number") {
    const safe = Math.round(clamp(age.years, ranges.age.safeMin, ranges.age.safeMax));
    if (safe !== age.years) { notes.push("age " + age.years + " -> " + safe); age.years = safe; }
  }
  if (isObject(height) && typeof height.cm === "number") {
    const safe = clamp(height.cm, ranges.heightCm.safeMin, ranges.heightCm.safeMax);
    if (safe !== height.cm) { notes.push("height " + height.cm + " -> " + safe); height.cm = safe; }
  }
  return notes;
}

export const newSpec = (gender: Gender = "female"): Spec => ({
  specVersion: "1.0", name: "AVARA human", gender,
  animation: { source: "mixamo", clip: "Idle" },
  export: { format: "glb", rig: "mixamo", visemes: true, bakeTextures: true, previewFocus: "full_body_front" },
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function deepMerge<T extends Record<string, unknown>>(base: T, extra: Record<string, unknown>): T {
  for (const [key, value] of Object.entries(extra)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) continue;
    const current = base[key];
    if (isObject(value) && isObject(current)) deepMerge(current, value);
    else (base as Record<string, unknown>)[key] = structuredClone(value);
  }
  return base;
}

const scale = (part: Record<string, unknown>, factor: number) => {
  for (const group of ["body", "face"]) {
    const values = part[group];
    if (!isObject(values)) continue;
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === "number") values[key] = Math.round(value * factor * 100) / 100;
    }
  }
  return part;
};

export function applyEntry(spec: Spec, entry: VocabEntry, factor = 1): Spec {
  const part = entry.setByGender?.[spec.gender] ?? entry.set;
  if (!part) return spec;
  const copy = structuredClone(part);
  deepMerge(spec, entry.scales ? scale(copy, factor) : copy);
  clampSpec(spec);
  return spec;
}

// Small JSON Schema subset validator (type, const, enum, ranges, lengths, pattern, objects, allOf, if/then, oneOf).
const typeOk = (type: string, value: unknown) =>
  type === "null" ? value === null : type === "integer" ? Number.isInteger(value) :
  type === "array" ? Array.isArray(value) : type === "object" ? isObject(value) : typeof value === type;

function check(node: unknown, value: unknown, path: string, errors: string[]) {
  if (!isObject(node)) return;
  if ("const" in node && JSON.stringify(value) !== JSON.stringify(node.const)) errors.push(`${path} must be ${JSON.stringify(node.const)}`);
  if (Array.isArray(node.enum) && !node.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) errors.push(`${path} is not an allowed value`);
  if (node.type) {
    const types = (Array.isArray(node.type) ? node.type : [node.type]) as string[];
    if (!types.some((type) => typeOk(type, value))) { errors.push(`${path} should be ${types.join(" or ")}`); return; }
  }
  if (typeof value === "number") {
    if (typeof node.minimum === "number" && value < node.minimum) errors.push(`${path} must be at least ${node.minimum}`);
    if (typeof node.maximum === "number" && value > node.maximum) errors.push(`${path} must be at most ${node.maximum}`);
  }
  if (typeof value === "string") {
    if (typeof node.minLength === "number" && value.length < node.minLength) errors.push(`${path} is too short`);
    if (typeof node.maxLength === "number" && value.length > node.maxLength) errors.push(`${path} is too long`);
    if (typeof node.pattern === "string" && !new RegExp(node.pattern, "u").test(value)) errors.push(`${path} has an invalid format`);
  }
  if (isObject(value)) {
    for (const key of (node.required as string[] | undefined) ?? []) if (!(key in value)) errors.push(`${path}.${key} is required`);
    const properties = isObject(node.properties) ? node.properties : {};
    for (const [key, item] of Object.entries(value)) {
      if (key in properties) check(properties[key], item, `${path}.${key}`, errors);
      else if (node.additionalProperties === false) errors.push(`${path}.${key} is not allowed`);
      else if (isObject(node.additionalProperties)) check(node.additionalProperties, item, `${path}.${key}`, errors);
    }
  }
  for (const sub of (node.allOf as unknown[] | undefined) ?? []) check(sub, value, path, errors);
  if (node.if && node.then) {
    const probe: string[] = [];
    check(node.if, value, path, probe);
    if (!probe.length) check(node.then, value, path, errors);
  }
  if (Array.isArray(node.oneOf)) {
    const matches = node.oneOf.filter((sub) => { const probe: string[] = []; check(sub, value, path, probe); return !probe.length; }).length;
    if (matches !== 1) errors.push(`${path} must match exactly one allowed form`);
  }
}

export function validateSpec(spec: unknown): string[] {
  const errors: string[] = [];
  check(schema, spec, "spec", errors);
  return errors;
}

export interface Step { id: string; category: string; question: string; optional?: boolean; genders?: Gender[] }
export const STEPS: Step[] = [
  { id: "gender", category: "gender", question: "Hi, I'm AVARA. Let's create a human together. Should they be a woman or a man?" },
  { id: "age", category: "age", question: "How old should they look?" },
  { id: "height", category: "height", question: "How tall?" },
  { id: "body", category: "body", question: "What kind of build?", optional: true },
  { id: "skin", category: "skin", question: "Which skin tone?" },
  { id: "hair-style", category: "hair-style", question: "Pick a hairstyle." },
  { id: "hair-color", category: "hair-color", question: "And the hair colour?" },
  { id: "eyebrows", category: "eyebrows", question: "Any preference for the eyebrows?", optional: true },
  { id: "facial-hair", category: "facial-hair", question: "Any facial hair?", optional: true, genders: ["male"] },
  { id: "eyes", category: "eyes", question: "Eye colour?", optional: true },
  { id: "clothing", category: "clothing", question: "What are they wearing?" },
  { id: "clothing-color", category: "clothing-color", question: "Main colour of the outfit?", optional: true },
  { id: "footwear", category: "footwear", question: "Shoes?" },
];

const PREFERRED: Record<string, string[]> = {
  body: ["athletic", "slim", "muscular", "heavy", "chubby", "stocky", "hourglass", "broad-shoulders"],
  "hair-style": ["hair-bald", "hair-buzzcut", "hair-short-curly", "hair-pixie", "hair-afro", "hair-dreadlocks", "hair-bob", "hair-bob-long", "hair-medium-center-part", "hair-bun", "hair-ponytail", "hair-slicked-back", "hair-undercut", "hair-thin-curly"],
  clothing: ["outfit-casual", "outfit-smart-casual", "outfit-suit", "outfit-office-casual", "outfit-summer", "outfit-winter", "outfit-weekend", "outfit-dress", "outfit-lab", "outfit-bomber"],
};

const label = (entry: VocabEntry) => entry.phrases[0].replace(/^./u, (char) => char.toUpperCase());

export function optionsFor(step: Step, gender: Gender): Option[] {
  if (step.id === "gender") return [{ id: "gender:female", label: "Woman" }, { id: "gender:male", label: "Man" }];
  const pool = ENTRIES.filter((entry) => entry.category === step.category && entry.genders.includes(gender));
  const preferred = PREFERRED[step.category];
  const chosen = preferred ? preferred.map((id) => pool.find((entry) => entry.id === id)).filter((entry): entry is VocabEntry => Boolean(entry)) : pool;
  const options = chosen.slice(0, 12).map((entry) => ({ id: entry.id, label: label(entry) }));
  return step.optional ? [...options, { id: "skip", label: "Skip" }] : options;
}

export const nextStep = (spec: Spec, done: Set<string>) =>
  STEPS.find((step) => !done.has(step.id) && (!step.genders || step.genders.includes(spec.gender)));

const phraseIndex = ENTRIES.flatMap((entry) => entry.phrases.map((phrase) => ({ phrase: phrase.toLowerCase(), entry })))
  .sort((a, b) => b.phrase.length - a.phrase.length);

/** Deterministic phrase matcher used when the Gateway is unavailable. */
export function matchText(text: string, spec: Spec): { spec: Spec; matched: VocabEntry[]; gender?: Gender } {
  let lower = " " + text.toLowerCase().replace(/[^a-z0-9' -]+/gu, " ") + " ";
  let gender: Gender | undefined;
  if (/\b(woman|female|girl|lady|she|her)\b/u.test(lower)) gender = "female";
  else if (/\b(man|male|guy|he|him|gentleman)\b/u.test(lower)) gender = "male";
  if (gender) spec.gender = gender;
  const matched: VocabEntry[] = [];
  for (const { phrase, entry } of phraseIndex) {
    const at = lower.indexOf(" " + phrase + " ");
    if (at < 0 || !entry.genders.includes(spec.gender) || matched.includes(entry)) continue;
    const before = lower.slice(Math.max(0, at - 12), at).trim();
    const word = Object.keys(vocabulary.intensity).find((key) => before.endsWith(key));
    applyEntry(spec, entry, word ? vocabulary.intensity[word] : 1);
    matched.push(entry);
    lower = lower.slice(0, at) + " " + "_".repeat(phrase.length) + " " + lower.slice(at + phrase.length + 2);
  }
  const years = /\b([2-7][0-9])\s*(?:years?|yo|y\/o)\b/u.exec(lower);
  if (years) deepMerge(spec, { age: { years: Number(years[1]) } });
  const cm = /\b(1[5-9][0-9]|200)\s*cm\b/u.exec(lower);
  if (cm) deepMerge(spec, { height: { cm: Number(cm[1]) } });
  return { spec, matched, gender };
}

const lookup = (category: string, spec: Spec, chosen: Map<string, string>) => {
  const id = chosen.get(category);
  return id ? entryById(id)?.phrases[0] : undefined;
};

const asset = (path?: string) => path?.split("/").pop()?.replace(/\.[^.]+$/, "").replaceAll("_", " ");

export function summarize(spec: Spec, chosen: Map<string, string>): Array<[string, string]> {
  const s = spec as Record<string, any>;
  const rows: Array<[string, string | undefined]> = [
    ["Preset", asset(s.basePreset)],
    ["Gender", spec.gender === "female" ? "Woman" : "Man"],
    ["Age", s.age?.years ? `${s.age.years}` : lookup("age", spec, chosen)],
    ["Height", s.height?.cm ? `${s.height.cm} cm` : undefined],
    ["Build", lookup("body", spec, chosen)],
    ["Skin", lookup("skin", spec, chosen) ?? s.skin?.texture],
    ["Hair", [lookup("hair-style", spec, chosen) ?? asset(s.hair?.head?.style), lookup("hair-color", spec, chosen)].filter(Boolean).join(", ") || undefined],
    ["Eyebrows", lookup("eyebrows", spec, chosen) ?? asset(s.hair?.eyebrows?.style) ??
      (s.hair?.eyebrows ? "Custom colour" : undefined)],
    ["Facial hair", lookup("facial-hair", spec, chosen) ?? asset(s.hair?.faceHair?.style)],
    ["Eyes", lookup("eyes", spec, chosen) ?? s.eyes?.irisColor],
    ["Outfit", [lookup("clothing", spec, chosen) ?? asset(s.clothing?.outfit?.item), lookup("clothing-color", spec, chosen)].filter(Boolean).join(", ") || undefined],
    ["Shoes", lookup("footwear", spec, chosen) ?? asset(s.clothing?.footwear?.item)],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

export function nameFor(spec: Spec, chosen: Map<string, string>): string {
  const s = spec as Record<string, any>;
  const parts = [spec.gender === "female" ? "Woman" : "Man", lookup("age", spec, chosen), lookup("hair-style", spec, chosen) ?? asset(s.hair?.head?.style), lookup("clothing", spec, chosen) ?? asset(s.clothing?.outfit?.item)];
  return parts.filter(Boolean).join(", ").slice(0, 80);
}
