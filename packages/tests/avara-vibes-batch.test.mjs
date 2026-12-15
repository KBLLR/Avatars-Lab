import { test } from "node:test";
import assert from "node:assert/strict";
import vocabulary from "../../docs/skills/humans-on-demand/vocabulary.json" with { type: "json" };
import ranges from "../../docs/skills/humans-on-demand/ranges.json" with { type: "json" };
import {
  BATCH_MAX,
  BATCH_MIN,
  clampBatchCount,
  describeHumanBriefly,
  generateBatchGroup,
  generateRandomHuman,
  parseVibeIntent,
} from "../../src/avara/random-batch.ts";

const entries = vocabulary.entries;
const byId = new Map(entries.map((entry) => [entry.id, entry]));

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function deepMerge(base, extra) {
  for (const [key, value] of Object.entries(extra)) {
    if (isObject(value) && isObject(base[key])) deepMerge(base[key], value);
    else base[key] = structuredClone(value);
  }
  return base;
}

const tools = {
  entries,
  safeLimits: { age: ranges.age, heightCm: ranges.heightCm },
  entryById: (id) => byId.get(id),
  newSpec: (gender = "female") => ({ specVersion: "1.0", name: "AVARA human", gender }),
  applyEntry: (spec, entry) => {
    const part = entry.setByGender?.[spec.gender] ?? entry.set;
    if (part) deepMerge(spec, structuredClone(part));
    return spec;
  },
  clampSpec: (spec) => {
    if (spec.age?.years !== undefined) {
      spec.age.years = Math.min(ranges.age.safeMax, Math.max(ranges.age.safeMin, Math.round(spec.age.years)));
    }
    if (spec.height?.cm !== undefined) {
      spec.height.cm = Math.min(ranges.heightCm.safeMax, Math.max(ranges.heightCm.safeMin, spec.height.cm));
    }
    return [];
  },
  validateSpec: (spec) => (spec?.specVersion === "1.0" && (spec.gender === "female" || spec.gender === "male") ? [] : ["invalid"]),
  deepMerge,
};

function seededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test("clampBatchCount enforces single (1) or group range 2..10", () => {
  assert.equal(clampBatchCount(0), 1);
  assert.equal(clampBatchCount(1), 1);
  assert.equal(clampBatchCount(2), BATCH_MIN);
  assert.equal(clampBatchCount(7), 7);
  assert.equal(clampBatchCount(10), BATCH_MAX);
  assert.equal(clampBatchCount(25), BATCH_MAX);
  assert.equal(clampBatchCount(Number.NaN), 1);
});

test("parseVibeIntent extracts random and group 2..10 requests from natural language", () => {
  assert.deepEqual(parseVibeIntent("surprise me with someone cool"), { random: true });
  assert.deepEqual(parseVibeIntent("create a group of 5 creative directors"), { batchCount: 5 });
  assert.deepEqual(parseVibeIntent("make a 90s jazz trio"), { batchCount: 3 });
  assert.deepEqual(parseVibeIntent("generate a quartet of women"), { batchCount: 4, genderLock: "female" });
  assert.deepEqual(parseVibeIntent("roll 12 random men"), { batchCount: 10, random: true, genderLock: "male" });
  assert.deepEqual(parseVibeIntent("make four random people"), { batchCount: 4, random: true });
  assert.deepEqual(parseVibeIntent("moody Berlin barista"), {});
});

test("generateRandomHuman builds coherent, safe-ranged humans avoiding existing names", () => {
  const rng = seededRng(7);
  const { spec, chosen } = generateRandomHuman(tools, {
    existingNames: ["Mara Vega"],
    rng,
  });
  assert.equal(spec.specVersion, "1.0");
  assert.ok(spec.gender === "female" || spec.gender === "male");
  assert.notEqual(spec.name, "AVARA human");
  assert.notEqual(spec.name, "Mara Vega");
  assert.ok(spec.age.years >= ranges.age.safeMin && spec.age.years <= ranges.age.safeMax);
  assert.ok(spec.height.cm >= ranges.heightCm.safeMin && spec.height.cm <= ranges.heightCm.safeMax);
  assert.ok(chosen.has("hair-style"));
  assert.ok(chosen.has("clothing"));
  assert.match(describeHumanBriefly(spec, chosen, tools.entryById), new RegExp(spec.name));
});

test("generateBatchGroup builds 2..10 distinct humans for random, vibe, and LLM-proposed groups", () => {
  const rng = seededRng(123);
  const randomGroup = generateBatchGroup(tools, { count: 10, mode: "random", rng });
  assert.equal(randomGroup.length, 10);
  assert.equal(new Set(randomGroup.map((m) => m.spec.name)).size, 10, "all 10 names should be distinct");
  assert.ok(randomGroup.every((m) => m.status === "queued"));

  const proposedGroup = generateBatchGroup(tools, {
    count: 3,
    mode: "vibe",
    proposals: [
      { name: "Sora", gender: "female", age: 29, height: 168, vocabularyIds: ["athletic", "hair-bob"] },
      { name: "Kenji", gender: "male", age: 34, height: 181, vocabularyIds: ["slim", "hair-buzzcut"] },
    ],
    rng,
  });
  assert.equal(proposedGroup.length, 3);
  assert.equal(proposedGroup[0].spec.name, "Sora");
  assert.equal(proposedGroup[0].spec.age.years, 29);
  assert.equal(proposedGroup[0].chosen.get("hair-style"), "hair-bob");
  assert.equal(proposedGroup[1].spec.name, "Kenji");
  assert.equal(proposedGroup[1].spec.gender, "male");
  // Third member auto-filled distinctly up to count=3.
  assert.ok(proposedGroup[2].spec.name && proposedGroup[2].spec.name !== "Sora" && proposedGroup[2].spec.name !== "Kenji");
});
