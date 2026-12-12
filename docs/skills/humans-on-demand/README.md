# Humans on Demand: data and builder

The skill instructions live in Core-X: `core-x/skills/humans-on-demand/SKILL.md` (with `manifest.json`). This folder holds the data the skill and the builder read, so there is a single copy:

- `human-spec.schema.json`: the human-spec contract (specVersion 1.0). Regenerate with `scripts/avatars/hg_make_spec_schema.py`.
- `vocabulary.json`: phrases mapped to real Human Generator keys. Check with `scripts/avatars/hg_check_vocabulary.py`.
- `examples/`: `elder-woman.json`, `tall-bearded-man.json`.

Builder: `scripts/avatars/hg_build_from_spec.py`. Human Generator exports are private; they stay in `var/hg-out/` (gitignored).
