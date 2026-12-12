"""Check docs/skills/humans-on-demand/vocabulary.json against the schema and the HG introspection dump.

python3 scripts/avatars/hg_check_vocabulary.py   -> exit 1 on any invalid descriptor.
"""
import copy
import json
from pathlib import Path
import sys

import jsonschema

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "docs/skills/humans-on-demand"
schema = json.loads((SKILL / "human-spec.schema.json").read_text())
vocab = json.loads((SKILL / "vocabulary.json").read_text())
dump = json.loads((ROOT / "var/hg-introspect/introspect.json").read_text())
validator = jsonschema.Draft202012Validator(schema)
known = {g: {k["name"] for k in dump["humans"][f"{g}-0"]["keys"]} for g in ("female", "male")}


def merge(base, extra):
    for key, value in extra.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            merge(base[key], value)
        else:
            base[key] = copy.deepcopy(value)
    return base


problems, seen = [], {}
for entry in vocab["entries"]:
    for gender in entry["genders"]:
        part = entry.get("setByGender", {}).get(gender) or entry.get("set")
        if part is None:
            problems.append(f"{entry['id']} ({gender}): no set/setByGender")
            continue
        spec = merge({"specVersion": "1.0", "name": "vocab-check", "gender": gender}, part)
        for error in validator.iter_errors(spec):
            problems.append(f"{entry['id']} ({gender}): {error.message[:140]}")
        for name in {**spec.get("body", {}), **spec.get("face", {})}:
            if name not in known[gender]:
                problems.append(f"{entry['id']} ({gender}): key {name!r} not in introspection dump")
        if entry["scales"]:
            for value in {**spec.get("body", {}), **spec.get("face", {})}.values():
                if abs(value) * 1.8 > 4:
                    problems.append(f"{entry['id']}: value {value} too large for scaling")
    for phrase in entry["phrases"]:
        seen.setdefault(phrase.lower(), []).append(entry["id"])
dups = {p: ids for p, ids in seen.items() if len(ids) > 1}
print(f"{len(vocab['entries'])} entries, {len(seen)} phrases, {len(dups)} duplicate phrases", dups if dups else "")
print("categories:", {c: sum(1 for e in vocab['entries'] if e['category'] == c) for c in sorted({e['category'] for e in vocab['entries']})})
for problem in problems:
    print("PROBLEM", problem)
sys.exit(1 if problems else 0)

