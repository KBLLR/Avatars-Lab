"""Generate docs/skills/humans-on-demand/human-spec.schema.json from the HG introspection dump.

Usage: python3 scripts/avatars/hg_make_spec_schema.py   (needs var/hg-introspect/introspect.json
and preset-ranges.json, produced by hg_introspect.py and the preset range scan documented in SKILL.md)
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DUMP = json.loads((ROOT / "var/hg-introspect/introspect.json").read_text())
RANGES = json.loads((ROOT / "var/hg-introspect/preset-ranges.json").read_text())["ranges"]
SAFE_ROWS = json.loads((ROOT / "docs/skills/humans-on-demand/ranges.json").read_text())["keys"]
OUT = ROOT / "docs/skills/humans-on-demand/human-spec.schema.json"
GENDERS = ("female", "male")
H = {g: DUMP["humans"][f"{g}-0"] for g in GENDERS}


def rng(path):
    row = RANGES[path]
    return row["min"], row["max"]


def num(path=None, lo=None, hi=None, description=None, pad=0.0):
    if path:
        lo, hi = rng(path)
    schema = {"type": "number", "minimum": round(lo - pad, 4), "maximum": round(hi + pad, 4)}
    if description:
        schema["description"] = description
    return schema


def key_group(categories, exclude=()):
    keys = {}
    for gender in GENDERS:
        for key in H[gender]["keys"]:
            if key["category"] in categories and key["name"] not in exclude:
                keys.setdefault(key["name"], f"{key['category']}/{key['subcategory'] or '-'}")
    # Calibrated safe ranges (ranges.json, from hg_range_sweep.py); the schema takes the union over
    # genders, the builder and the Avara client clamp per gender.
    def bounds(name):
        rows = [r for r in SAFE_ROWS if r["key"] == name]
        if not rows:
            return -2, 2
        return min(r["safeMin"] for r in rows), max(r["safeMax"] for r in rows)
    return {name: {"type": "number", "minimum": bounds(name)[0], "maximum": bounds(name)[1],
                   "description": group + " (safe range, see ranges.json)"}
            for name, group in sorted(keys.items())}


def options(gender, pcoll):
    return sorted(H[gender]["pcoll"][pcoll]["options"]["All"])


def by_gender(pointer, pcoll, nullable=False):
    """allOf entries that restrict a string property to the options installed for each gender."""
    entries = []
    for gender in GENDERS:
        values = options(gender, pcoll)
        if nullable:
            values = values + [None]
        entries.append({"if": {"properties": {"gender": {"const": gender}}, "required": ["gender"]},
                        "then": pointer(values)})
    return entries


def nested(path, values):
    schema = {"properties": {}}
    node = schema
    for step in path[:-1]:
        node["properties"][step] = {"properties": {}}
        node = node["properties"][step]
    node["properties"][path[-1]] = {"enum": values}
    return schema


hair_color = {
    "lightness": num("." + "hair.regular_hair.lightness", description="0 black .. ~3.4 very light; grey/white = high lightness + saltAndPepper"),
    "redness": num(".hair.regular_hair.redness", description="0 neutral .. 1 red/auburn"),
    "saltAndPepper": num(".hair.regular_hair.salt_and_pepper", description="0 none .. 1 fully grey/white mix"),
    "roots": num(".hair.regular_hair.roots", description="regrowth at roots, observed 0..0.28"),
    "rootLightness": num(".hair.regular_hair.root_lightness"),
    "rootRedness": num(".hair.regular_hair.root_redness"),
}
body_keys = key_group({"body_proportions"}, exclude={"height_150", "height_200"})
face_keys = key_group({"face_proportions", "face_presets", "special"}, exclude={"height_150", "height_200", "aged_female", "aged_male", "aged_young"})
color = {"type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "description": "sRGB hex; the builder converts to HG linear RGBA"}
ctrl_value = {"oneOf": [color, {"type": "number"}]}
cloth = lambda part: {  # noqa: E731
    "type": "object", "additionalProperties": False,
    "properties": {
        "item": {"type": ["string", "null"], "description": "relative HG path; null removes it"},
        "pattern": {"type": ["string", "null"], "enum": options("female", "clothing.outfit.pattern") + [None]},
        "patternOpacity": {"type": "number", "minimum": 0, "maximum": 1},
        "colors": {"type": "object", "description": "HG_Control socket name -> colour, e.g. 'Main Color_C0', Stitches, Buttons (outfit); Main Color_C0, Sole, Laces (footwear); PC1..PC3 for pattern colours",
                   "additionalProperties": ctrl_value},
    }}
all_of = []
all_of += by_gender(lambda v: nested(("hair", "head", "style"), v), "hair.regular_hair", nullable=True)
all_of += by_gender(lambda v: nested(("clothing", "outfit", "item"), v), "clothing.outfit", nullable=True)
all_of += by_gender(lambda v: nested(("clothing", "footwear", "item"), v), "clothing.footwear", nullable=True)
all_of.append({"if": {"properties": {"gender": {"const": "male"}}, "required": ["gender"]},
               "then": nested(("hair", "faceHair", "style"), options("male", "hair.face_hair") + [None])})
all_of.append({"if": {"properties": {"gender": {"const": "female"}}, "required": ["gender"]},
               "then": {"properties": {"hair": {"properties": {"faceHair": False}}}}})
for gender in GENDERS:
    names = sorted({o.rsplit("/", 1)[-1].replace(".png", "") for o in H[gender]["pcoll"]["skin.texture"]["options"]["Default 1K"]})
    all_of.append({"if": {"properties": {"gender": {"const": gender}}, "required": ["gender"]},
                   "then": nested(("skin", "texture"), names)})
    presets = sorted(DUMP["presets"][gender]["options"])
    all_of.append({"if": {"properties": {"gender": {"const": gender}}, "required": ["gender"]},
                   "then": {"properties": {"basePreset": {"enum": presets}}}})

schema = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://core-x.local/avatar-labs/humans-on-demand/human-spec.schema.json",
    "title": "Humans on Demand: human spec",
    "description": "Dialogue-built description of a Human Generator character. Mirrors Human.as_dict() "
                   "(age, keys, skin, eyes, height, hair, clothing) with friendlier names plus expression, pose, "
                   "animation and export. Option lists and ranges are generated from HG " + DUMP["humgen"] + " introspection.",
    "x-generatedFrom": {"humgen": DUMP["humgen"], "blender": DUMP["blender"],
                        "bodyKeys": len(body_keys), "faceKeys": len(face_keys),
                        "presets": {g: len(DUMP["presets"][g]["options"]) for g in GENDERS},
                        "hairHead": {g: len(options(g, "hair.regular_hair")) for g in GENDERS},
                        "outfits": {g: len(options(g, "clothing.outfit")) for g in GENDERS},
                        "footwear": {g: len(options(g, "clothing.footwear")) for g in GENDERS}},
    "type": "object",
    "required": ["specVersion", "name", "gender"],
    "additionalProperties": False,
    "properties": {
        "specVersion": {"const": "1.0"},
        "name": {"type": "string", "minLength": 1, "maxLength": 80},
        "gender": {"enum": list(GENDERS)},
        "basePreset": {"type": "string", "description": "optional HG preset path (models/<gender>/<set>/<name>.json). Default: Caucasian 1."},
        "age": {"type": "object", "additionalProperties": False, "properties": {
            "years": {"type": "integer", "minimum": 20, "maximum": 70, "description": "HG's tested range; keys aged_* are driven by this, do not set them"},
            "wrinkles": num(".age.age_wrinkles", description="0..6"),
            "color": num(".age.age_color", description="age skin tint 0..1")}},
        "height": {"type": "object", "additionalProperties": False, "properties": {
            "cm": {"type": "number", "minimum": 150, "maximum": 200, "description": "HG height range; the builder closes the loop on the measured height"}}},
        "body": {"type": "object", "additionalProperties": False, "properties": body_keys,
                 "description": "HG body keys, -2..2 (0 = base, +-1 = typical slider extreme). Unlisted keys keep the base preset's values."},
        "face": {"type": "object", "additionalProperties": False, "properties": face_keys,
                 "description": "HG face keys incl. face_presets (asian/black/caucasian/variation_*) and eye specials."},
        "skin": {"type": "object", "additionalProperties": False, "properties": {
            "texture": {"type": "string", "description": "Female 01 (lightest) .. Female 10 (darkest); Male likewise"},
            "textureResolution": {"enum": H["female"]["pcoll"]["skin.texture"]["categories"], "default": "Default 4K"},
            "tone": num(".skin.tone", description="multiplier on the texture colour; 1 = as photographed"),
            "redness": num(".skin.redness"), "saturation": num(".skin.saturation", pad=0.05),
            "freckles": num(".skin.freckles", description="observed 0..0.5"), "splotches": num(".skin.splotches", description="observed 0..0.3"),
            "roughnessMultiplier": num(".skin.roughness_multiplier", pad=0.0), "normalStrength": num(".skin.normal_strength"),
            "cavityStrength": num(".skin.cavity_strength"),
            "makeup": {"type": "object", "additionalProperties": False, "properties": {
                "foundationAmount": {"type": "number", "minimum": 0, "maximum": 1}, "foundationColor": color,
                "blushOpacity": {"type": "number", "minimum": 0, "maximum": 1}, "blushColor": color,
                "lipstickOpacity": {"type": "number", "minimum": 0, "maximum": 1}, "lipstickColor": color,
                "eyelinerOpacity": {"type": "number", "minimum": 0, "maximum": 1}, "eyelinerColor": color,
                "eyebrowsOpacity": {"type": "number", "minimum": 0, "maximum": 1}, "eyebrowsColor": color,
                "beardShadow": {"type": "number", "minimum": 0, "maximum": 1, "description": "male only"},
                "mustacheShadow": {"type": "number", "minimum": 0, "maximum": 1, "description": "male only"}}}}},
        "eyes": {"type": "object", "additionalProperties": False, "properties": {"irisColor": color, "scleraColor": color}},
        "hair": {"type": "object", "additionalProperties": False, "properties": {
            "head": {"type": "object", "additionalProperties": False, "properties": {
                "style": {"type": ["string", "null"], "description": "hair/head/<gender>/<set>/<name>.json; null = bald"}, **hair_color}},
            "eyebrows": {"type": "object", "additionalProperties": False, "properties": {
                "style": {"enum": sorted(json.loads((ROOT / "var/hg-introspect/preset-ranges.json").read_text())["set_values"][".hair.eyebrows.set"]), "description": "HG eyebrow set found in the installed presets"},
                "lightness": num(".hair.eyebrows.lightness"), "redness": num(".hair.eyebrows.redness")}},
            "faceHair": {"type": "object", "additionalProperties": False, "description": "male only", "properties": {
                "style": {"type": ["string", "null"]},
                "lightness": num(".hair.face_hair.lightness"), "redness": num(".hair.face_hair.redness"),
                "saltAndPepper": num(".hair.face_hair.salt_and_pepper")}}}},
        "clothing": {"type": "object", "additionalProperties": False, "properties": {"outfit": cloth("outfit"), "footwear": cloth("footwear")}},
        "expression": {"type": ["string", "null"], "enum": options("female", "expression") + [None],
                       "description": "preview only by default: 1-click expression shape key; the exported GLB keeps a neutral face for TalkingHead to drive"},
        "pose": {"type": ["string", "null"], "enum": options("female", "pose") + [None],
                 "description": "preview only; final export uses the rest pose"},
        "animation": {"type": "object", "additionalProperties": False, "required": ["source", "clip"], "properties": {
            "source": {"const": "mixamo"}, "clip": {"type": "string", "description": "Mixamo clip name, resolved at runtime by TalkingHead; never imported into the HG library"},
            "url": {"type": "string"}}},
        "export": {"type": "object", "additionalProperties": False, "properties": {
            "format": {"const": "glb"}, "rig": {"const": "mixamo"}, "visemes": {"const": True}, "arkit": {"const": True},
            "bakeTextures": {"type": "boolean", "default": False, "description": "false = GLB has empty skin textures (fast, structure only); true = bake for visible skin/hair colour"},
            "hairQuality": {"enum": ["ultra", "high", "medium", "low", "haircap_only"], "default": "medium", "description": "HG haircard quality used for the GLB; particle hair cannot be exported to glTF"},
            "previewFocus": {"enum": ["full_body_front", "full_body_side", "head_front", "head_side"]}}},
    },
    "allOf": all_of,
}
OUT.write_text(json.dumps(schema, indent=2) + "\n")
print("wrote", OUT, "body", len(body_keys), "face", len(face_keys), "bytes", OUT.stat().st_size)

