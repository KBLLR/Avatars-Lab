import type { Gender, Spec, VocabEntry } from "./spec";

export const BATCH_MIN = 2;
export const BATCH_MAX = 10;

export interface GroupMemberProposal {
  name?: string;
  gender?: Gender;
  age?: number;
  height?: number;
  vocabularyIds?: string[];
  specPatch?: Record<string, unknown>;
}

export interface BatchMember {
  spec: Spec;
  chosen: Map<string, string>;
  status: "queued" | "building" | "done" | "failed" | "cancelled";
  builtId?: string;
  error?: string;
}

export interface SpecTools {
  entries: readonly VocabEntry[];
  safeLimits: { age: { safeMin: number; safeMax: number }; heightCm: { safeMin: number; safeMax: number } };
  entryById: (id: string) => VocabEntry | undefined;
  newSpec: (gender?: Gender) => Spec;
  applyEntry: (spec: Spec, entry: VocabEntry, factor?: number) => Spec;
  clampSpec: (spec: Spec) => string[];
  validateSpec: (spec: unknown) => string[];
  deepMerge: <T extends Record<string, unknown>>(base: T, extra: Record<string, unknown>) => T;
}

const FEMALE_NAMES = [
  "Mara", "Sora", "Nadia", "Cleo", "Ines", "Tessa", "Yuki", "Freya", "Alma", "Zara",
  "Elena", "Mina", "Camille", "Lina", "Nora", "Vera", "Iris", "Salome", "Maya", "Kira",
];
const MALE_NAMES = [
  "Mateo", "Kenji", "Soren", "Idris", "Lucas", "Dante", "Tariq", "Jonas", "Rafael", "Theo",
  "Milan", "Elias", "Omar", "Nico", "Julian", "Hugo", "Bram", "Kaito", "Devon", "Arlo",
];
const SURNAMES = [
  "Vega", "Sato", "Lind", "Moreau", "Khoury", "Silva", "Novak", "Okafor", "Reyes", "Keller",
  "Solis", "Takahashi", "Costa", "Mercer", "Bauer", "Ndiaye", "Rossi", "Park", "Alvarez", "Quinn",
];

const RANDOM_CATEGORIES = [
  "body",
  "skin",
  "hair-style",
  "hair-color",
  "eyebrows",
  "eyes",
  "clothing",
  "clothing-color",
  "footwear",
] as const;

const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

export function clampBatchCount(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round(value);
  if (rounded <= 1) return 1;
  return Math.max(BATCH_MIN, Math.min(BATCH_MAX, rounded));
}

export function parseVibeIntent(text: string): { batchCount?: number; random?: boolean; genderLock?: Gender } {
  const lower = text.toLowerCase();
  const random = /\b(random(?:ize)?|surprise me|dealer'?s choice|pick for me|anything|any random|roll (?:one|a human|a group|a batch))\b/u.test(lower);

  let batchCount: number | undefined;
  const digitMatch =
    /\b(?:group|batch|cast|team|crew|trio|quartet|band|squad|set|pack|lineup)\s+(?:of\s+)?(\d{1,2})\b/u.exec(lower) ||
    /\b(\d{1,2})\s+(?:people|humans|characters|friends|members|folks|adults|women|men|portraits|avatars|models|musicians|artists|editors|designers|dancers|players)\b/u.exec(lower) ||
    /\b(?:make|build|generate|create|roll)\s+(\d{1,2})\b/u.exec(lower);
  if (digitMatch) {
    const parsed = Number(digitMatch[1]);
    if (parsed >= BATCH_MIN) batchCount = clampBatchCount(parsed);
  } else {
    const wordPattern = Object.keys(NUMBER_WORDS).join("|");
    const wordMatch =
      new RegExp(`\\b(?:group|batch|cast|team|crew|band|squad|set)\\s+(?:of\\s+)?(${wordPattern})\\b`, "u").exec(lower) ||
      new RegExp(`\\b(${wordPattern})\\s+(?:people|humans|characters|friends|members|folks|adults|women|men|avatars|models|musicians|artists|editors|designers)\\b`, "u").exec(lower) ||
      new RegExp(`\\b(?:make|build|generate|create|roll)\\s+(${wordPattern})\\b`, "u").exec(lower);
    if (wordMatch) {
      batchCount = clampBatchCount(NUMBER_WORDS[wordMatch[1]]);
    } else if (/\b(trio)\b/u.test(lower)) {
      batchCount = 3;
    } else if (/\b(quartet)\b/u.test(lower)) {
      batchCount = 4;
    } else if (/\b(duo|pair of (?:people|humans|characters|friends))\b/u.test(lower)) {
      batchCount = 2;
    }
  }

  let genderLock: Gender | undefined;
  if (/\b(?:all\s+)?(?:women|female|ladies|girls)\b/u.test(lower) && !/\b(?:men|male|guys|mixed|co-ed)\b/u.test(lower)) {
    genderLock = "female";
  } else if (/\b(?:all\s+)?(?:men|male|guys|gentlemen)\b/u.test(lower) && !/\b(?:women|female|ladies|mixed|co-ed)\b/u.test(lower)) {
    genderLock = "male";
  }

  return {
    ...(batchCount ? { batchCount } : {}),
    ...(random ? { random: true } : {}),
    ...(genderLock ? { genderLock } : {}),
  };
}

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

function pickInt(min: number, max: number, rng: () => number): number {
  return Math.round(min + rng() * (max - min));
}

function uniqueName(gender: Gender, used: Set<string>, rng: () => number): string {
  const firstPool = gender === "female" ? FEMALE_NAMES : MALE_NAMES;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = `${pick(firstPool, rng)} ${pick(SURNAMES, rng)}`;
    const key = candidate.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      return candidate;
    }
  }
  const fallback = `${pick(firstPool, rng)} ${Math.floor(10 + rng() * 89)}`;
  used.add(fallback.toLowerCase());
  return fallback;
}

function safeApply(
  tools: SpecTools,
  spec: Spec,
  chosen: Map<string, string>,
  entry: VocabEntry | undefined,
): boolean {
  if (!entry || !entry.genders.includes(spec.gender)) return false;
  const trial = structuredClone(spec);
  tools.applyEntry(trial, entry);
  tools.clampSpec(trial);
  if (tools.validateSpec(trial).length) return false;
  for (const key of Object.keys(spec)) delete spec[key];
  Object.assign(spec, trial);
  chosen.set(entry.category, entry.id);
  return true;
}

export function generateRandomHuman(
  tools: SpecTools,
  options: {
    gender?: Gender;
    existingNames?: Iterable<string>;
    rng?: () => number;
    preserveClothing?: Record<string, unknown>;
  } = {},
): { spec: Spec; chosen: Map<string, string> } {
  const rng = options.rng ?? Math.random;
  const used = new Set<string>([...(options.existingNames ?? [])].map((name) => name.trim().toLowerCase()));
  const gender: Gender = options.gender ?? (rng() < 0.5 ? "female" : "male");
  const spec = tools.newSpec(gender);
  const chosen = new Map<string, string>();

  const ageMin = Math.max(tools.safeLimits.age.safeMin, 22);
  const ageMax = Math.min(tools.safeLimits.age.safeMax, 68);
  const heightMin = Math.max(tools.safeLimits.heightCm.safeMin, gender === "female" ? 156 : 168);
  const heightMax = Math.min(tools.safeLimits.heightCm.safeMax, gender === "female" ? 182 : 194);

  tools.deepMerge(spec, {
    name: uniqueName(gender, used, rng),
    age: { years: pickInt(ageMin, ageMax, rng) },
    height: { cm: pickInt(heightMin, heightMax, rng) },
  });

  for (const category of RANDOM_CATEGORIES) {
    const pool = tools.entries.filter((entry) => entry.category === category && entry.genders.includes(gender));
    if (!pool.length) continue;
    safeApply(tools, spec, chosen, pick(pool, rng));
  }

  if (gender === "male" && rng() < 0.55) {
    const beardPool = tools.entries.filter((entry) => entry.category === "facial-hair" && entry.genders.includes("male"));
    if (beardPool.length) safeApply(tools, spec, chosen, pick(beardPool, rng));
  }

  if (options.preserveClothing) {
    const trial = structuredClone(spec);
    tools.deepMerge(trial, { clothing: options.preserveClothing });
    tools.clampSpec(trial);
    if (!tools.validateSpec(trial).length) {
      for (const key of Object.keys(spec)) delete spec[key];
      Object.assign(spec, trial);
    }
  }

  tools.clampSpec(spec);
  return { spec, chosen };
}

export function generateBatchGroup(
  tools: SpecTools,
  options: {
    count: number;
    mode: "random" | "vibe";
    baseSpec?: Spec;
    baseChosen?: Map<string, string>;
    proposals?: readonly GroupMemberProposal[];
    genderLock?: Gender;
    existingNames?: Iterable<string>;
    rng?: () => number;
  },
): BatchMember[] {
  const count = clampBatchCount(options.count);
  const rng = options.rng ?? Math.random;
  const used = new Set<string>([...(options.existingNames ?? [])].map((name) => name.trim().toLowerCase()));
  const members: BatchMember[] = [];
  const proposals = options.proposals ?? [];

  for (let index = 0; index < count; index += 1) {
    const proposal = proposals[index];
    const gender: Gender =
      proposal?.gender ??
      options.genderLock ??
      (index === 0 && options.mode === "vibe" && options.baseSpec ? options.baseSpec.gender : index % 2 === 0 ? "female" : "male");

    if (proposal) {
      const { spec, chosen } = generateRandomHuman(tools, { gender, existingNames: used, rng });
      if (proposal.name?.trim()) {
        const clean = proposal.name.trim().slice(0, 80);
        const key = clean.toLowerCase();
        spec.name = used.has(key) ? `${clean} ${index + 1}` : clean;
        used.add(spec.name.toLowerCase());
      } else {
        used.add(spec.name.toLowerCase());
      }
      if (typeof proposal.age === "number") tools.deepMerge(spec, { age: { years: Math.round(proposal.age) } });
      if (typeof proposal.height === "number") tools.deepMerge(spec, { height: { cm: Math.round(proposal.height) } });
      if (proposal.specPatch && typeof proposal.specPatch === "object") {
        const trial = tools.deepMerge(structuredClone(spec), proposal.specPatch);
        trial.gender = gender;
        tools.clampSpec(trial);
        if (!tools.validateSpec(trial).length) Object.assign(spec, trial);
      }
      for (const id of proposal.vocabularyIds ?? []) {
        safeApply(tools, spec, chosen, tools.entryById(id));
      }
      tools.clampSpec(spec);
      members.push({ spec, chosen, status: "queued" });
      continue;
    }

    if (index === 0 && options.mode === "vibe" && options.baseSpec && !tools.validateSpec(options.baseSpec).length) {
      const spec = structuredClone(options.baseSpec);
      const chosen = new Map(options.baseChosen ?? []);
      if (!spec.name || spec.name === "AVARA human" || used.has(spec.name.toLowerCase())) {
        spec.name = uniqueName(spec.gender, used, rng);
      } else {
        used.add(spec.name.toLowerCase());
      }
      tools.clampSpec(spec);
      members.push({ spec, chosen, status: "queued" });
      continue;
    }

    const { spec, chosen } = generateRandomHuman(tools, { gender, existingNames: used, rng });
    used.add(spec.name.toLowerCase());

    if (options.mode === "vibe" && options.baseSpec) {
      const base = options.baseSpec as Record<string, any>;
      // Keep the group's age cohort & vibe close to the base character while giving every member a distinct identity.
      if (typeof base.age?.years === "number") {
        const drifted = base.age.years + pickInt(-7, 7, rng);
        tools.deepMerge(spec, { age: { years: drifted } });
      }
      // Share wardrobe style category when compatible with this member's gender.
      const baseClothingId = options.baseChosen?.get("clothing");
      if (baseClothingId && rng() < 0.7) {
        safeApply(tools, spec, chosen, tools.entryById(baseClothingId));
      }
      const baseColorId = options.baseChosen?.get("clothing-color");
      if (baseColorId && rng() < 0.5) {
        safeApply(tools, spec, chosen, tools.entryById(baseColorId));
      }
      tools.clampSpec(spec);
    }

    members.push({ spec, chosen, status: "queued" });
  }

  return members;
}

export function describeHumanBriefly(spec: Spec, chosen: Map<string, string>, entryById: (id: string) => VocabEntry | undefined): string {
  const s = spec as Record<string, any>;
  const parts = [
    spec.name,
    spec.gender === "female" ? "woman" : "man",
    typeof s.age?.years === "number" ? `${s.age.years}` : undefined,
    typeof s.height?.cm === "number" ? `${s.height.cm} cm` : undefined,
    chosen.get("hair-style") ? entryById(chosen.get("hair-style")!)?.phrases[0] : undefined,
    chosen.get("clothing") ? entryById(chosen.get("clothing")!)?.phrases[0] : undefined,
  ].filter(Boolean);
  return parts.join(", ");
}
