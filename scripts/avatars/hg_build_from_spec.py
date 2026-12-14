"""Apply a Humans-on-Demand spec with HumGen3D and export a TalkingHead-ready GLB.

Usage (headless, serial):
  Blender -b --factory-startup -noaudio --python scripts/avatars/hg_build_from_spec.py -- \
      --spec docs/skills/humans-on-demand/examples/elder-woman.json --output var/hg-out/spec-001 [--preview]

--preview renders a thumbnail only (no facial rig, no export). Without it the human is exported
through hg_generate.export_human (ARKit + Oculus visemes + Mixamo bones) and validated. Output
must stay under var/hg-out of this checkout (generated HG output is private, never committed).
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import runpy
import sys
import traceback

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SPEC_VERSION = "1.0"
HAIR_COLOR_FIELDS = {"lightness": "lightness", "redness": "redness", "saltAndPepper": "salt_and_pepper",
                     "roots": "roots", "rootLightness": "root_lightness", "rootRedness": "root_redness"}
SKIN_FIELDS = {"tone": "tone", "redness": "redness", "saturation": "saturation", "freckles": "freckles",
               "splotches": "splotches", "roughnessMultiplier": "roughness_multiplier",
               "normalStrength": "normal_strength", "cavityStrength": "cavity_strength"}
MAKEUP_FIELDS = {"foundationAmount": "foundation_amount", "foundationColor": "foundation_color",
                 "blushOpacity": "blush_opacity", "blushColor": "blush_color",
                 "lipstickOpacity": "lipstick_opacity", "lipstickColor": "lipstick_color",
                 "eyelinerOpacity": "eyeliner_opacity", "eyelinerColor": "eyeliner_color",
                 "eyebrowsOpacity": "eyebrows_opacity", "eyebrowsColor": "eyebrows_color",
                 "beardShadow": "beard_shadow", "mustacheShadow": "mustache_shadow"}
RANGES = json.loads((ROOT / "docs/skills/humans-on-demand/ranges.json").read_text())
SAFE = {(row["gender"], row["key"]): (row["safeMin"], row["safeMax"]) for row in RANGES["keys"]}
DEFAULT_CLOTHING = {
    "male": {"outfit": {"item": "outfits/male/Casual/Casual_Weekday.blend"},
             "footwear": {"item": "footwear/male/Sneakers/HG_Leather_Sneakers_Male.blend"}},
    "female": {"outfit": {"item": "outfits/female/Casual/Relaxed_Weekday.blend"},
               "footwear": {"item": "footwear/female/Sneakers/HG_Leather_Sneakers_Female.blend"}},
}
FOCUS = {"full_body_front": (0, -2.6, 50, 0.9), "head_front": (0, -1.0, 135, 0.14),
         "full_body_side": (-2.6, -2.6, 50, 0.9), "head_side": (-1.0, -1.0, 135, 0.14)}


def srgb_to_linear(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def color(value):
    """#RRGGBB (sRGB) -> linear RGBA, as HG's own eye-colour helper does."""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError(f"Colour must be #RRGGBB, got {value!r}")
    parts = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [srgb_to_linear(c) for c in parts] + [1.0]


def write_json(path, data):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, indent=2, default=str) + "\n")
    temporary.replace(path)


def make_safe(spec):
    """Clamp body/face keys, age and height to the calibrated safe ranges (ranges.json) and dress
    unclothed specs. Returns (safe spec, list of notes); every change is reported, nothing silent."""
    spec = json.loads(json.dumps(spec))
    gender, notes = spec.get("gender"), []
    for group in ("body", "face"):
        for name, value in list(spec.get(group, {}).items()):
            bounds = SAFE.get((gender, name))
            if bounds is None or not isinstance(value, (int, float)):
                continue
            safe = min(bounds[1], max(bounds[0], float(value)))
            if safe != value:
                spec[group][name] = safe
                notes.append({"field": f"{group}.{name}", "wanted": value, "actual": safe, "ok": True,
                              "note": f"clamped to safe range [{bounds[0]}, {bounds[1]}]"})
    for field, unit, limits in (("age", "years", RANGES["age"]), ("height", "cm", RANGES["heightCm"])):
        value = spec.get(field, {}).get(unit)
        if isinstance(value, (int, float)):
            safe = min(limits["safeMax"], max(limits["safeMin"], value))
            if safe != value:
                spec[field][unit] = type(value)(safe)
                notes.append({"field": f"{field}.{unit}", "wanted": value, "actual": safe, "ok": True,
                              "note": "clamped to safe range"})
    clothing = spec.setdefault("clothing", {})
    for part, default in DEFAULT_CLOTHING.get(gender, {}).items():
        if part not in clothing:
            clothing[part] = json.loads(json.dumps(default))
            notes.append({"field": f"clothing.{part}", "wanted": None, "actual": default["item"], "ok": True,
                          "note": "unspecified; default outfit applied so the human is never unclothed"})
    return spec, notes


def clean_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)


class Applier:
    def __init__(self, human, spec, warnings):
        self.human, self.spec, self.warnings = human, spec, warnings
        self.errors = []

    def fail(self, message):
        self.errors.append(message)

    def keys(self):
        wanted = {**self.spec.get("body", {}), **self.spec.get("face", {})}
        touched = False
        for name, value in wanted.items():
            key = self.human.keys.get(name)
            if key is None:
                self.fail(f"Unknown body/face key: {name}")
                continue
            if hasattr(key, "set_without_update"):
                key.set_without_update(float(value))
            else:
                key.value = float(value)
            touched = True
        if touched:
            self.human.keys.update_human_from_key_change()

    def age_and_height(self):
        human = self.human
        age = self.spec.get("age", {})
        if "years" in age:
            human.age.set(int(age["years"]))
        if "wrinkles" in age:
            human.age.age_wrinkles.value = float(age["wrinkles"])
        if "color" in age:
            human.age.age_color.value = float(age["color"])
        height = self.spec.get("height", {})
        if "cm" in height:
            # Other keys (age, leg length, ...) change the measured height, so close the loop:
            # request, measure, correct. Height.set() returns early when the new value is 0, so
            # both height livekeys are cleared before every attempt.
            target, request = float(height["cm"]), float(height["cm"])
            for _ in range(3):
                for name in ("height_150", "height_200"):
                    key = human.keys.get(name)
                    if key is not None:
                        key.value = 0.0
                human.height.set(min(200.0, max(150.0, request)))
                error = target - human.height.centimeters
                if abs(error) <= 0.75:
                    break
                request += error

    def skin(self):
        skin = self.spec.get("skin", {})
        gender = self.human.gender
        if "texture" in skin:
            resolution = skin.get("textureResolution", "Default 4K")
            path = f"textures/{gender}/{resolution}/{skin['texture']}.png"
            if path not in self.human.skin.texture.get_options():
                self.fail(f"Unknown skin texture: {path}")
            else:
                self.human.skin.texture.set(path)
        for field, attr in SKIN_FIELDS.items():
            if field in skin:
                getattr(self.human.skin, attr).value = float(skin[field])
        for field, value in skin.get("makeup", {}).items():
            attr = MAKEUP_FIELDS.get(field)
            node = getattr(self.human.skin.gender_specific, attr, None) if attr else None
            if node is None:
                self.warnings.append(f"Makeup field not available for this gender: {field}")
                continue
            node.value = color(value) if isinstance(value, str) else float(value)

    def eyes(self):
        eyes = self.spec.get("eyes", {})
        if "irisColor" in eyes:
            self.human.eyes.iris_color.value = color(eyes["irisColor"])
        if "scleraColor" in eyes:
            self.human.eyes.sclera_color.value = color(eyes["scleraColor"])

    def hair(self):
        hair = self.spec.get("hair", {})
        data = {}
        for field, category in (("head", "regular_hair"), ("eyebrows", "eyebrows"), ("faceHair", "face_hair")):
            if field not in hair:
                continue
            if category == "face_hair" and self.human.gender != "male":
                self.warnings.append("faceHair ignored: HG has no female facial hair")
                continue
            item = hair[field]
            # HG records even a missing set as active and hides all brows.
            if field == "eyebrows" and item.get("style"):
                available = {m.particle_system.name for m in self.human.hair.eyebrows.modifiers}
                if item["style"] not in available:
                    raise ValueError(f"Eyebrow set unavailable on this preset: {item['style']}")
            entry = {}
            if "style" in item and item["style"] is not None:
                entry["set"] = item["style"]
            for name, attr in HAIR_COLOR_FIELDS.items():
                if name in item:
                    entry[attr] = float(item[name])
            data[category] = entry
            if field == "head" and item.get("style", "keep") is None:
                self.human.hair.regular_hair.remove_all()
            if field == "faceHair" and item.get("style", "keep") is None:
                self.human.hair.face_hair.remove_all()
        if data:
            self.errors.extend(self.human.hair.set_from_dict(data))

    def clothing(self):
        for part in ("outfit", "footwear"):
            item = self.spec.get("clothing", {}).get(part)
            if item is None:
                continue
            content = getattr(self.human.clothing, part)
            if "item" in item:
                if item["item"] is None:
                    content.remove()
                else:
                    content.set(item["item"])
            for obj in content.objects:
                material = obj.data.materials[0] if obj.data.materials else None
                control = material.node_tree.nodes.get("HG_Control") if material and material.node_tree else None
                if item.get("pattern"):
                    content.pattern.set(item["pattern"], obj)
                if control is None:
                    self.warnings.append(f"{part}: {obj.name} has no HG_Control node")
                    continue
                for socket, value in item.get("colors", {}).items():
                    if socket not in control.inputs:
                        self.warnings.append(f"{part}: no colour socket {socket!r} on {obj.name}")
                        continue
                    control.inputs[socket].default_value = color(value) if isinstance(value, str) else float(value)
                if "patternOpacity" in item and "Pattern Opacity" in control.inputs:
                    control.inputs["Pattern Opacity"].default_value = float(item["patternOpacity"])

    def preview_extras(self):
        if self.spec.get("expression"):
            self.human.expression.set(self.spec["expression"])
        if self.spec.get("pose"):
            self.human.pose.set(self.spec["pose"])

    def run(self, preview):
        for step in (self.keys, self.age_and_height, self.skin, self.eyes, self.hair, self.clothing):
            try:
                step()
            except Exception as error:  # noqa: BLE001 - report every failed step, not just the first
                self.fail(f"{step.__name__}: {type(error).__name__}: {error}")
                traceback.print_exc()
        if preview:
            try:
                self.preview_extras()
            except Exception as error:  # noqa: BLE001
                self.warnings.append(f"expression/pose skipped: {type(error).__name__}: {error}")
        return self


def readback(human, spec):
    """Read the applied values back from HG and compare them with what the spec asked for."""
    actual = {"age": human.age.as_dict(), "height_cm": round(human.height.centimeters, 2),
              "skin": human.skin.as_dict(), "eyes": human.eyes.as_dict(), "hair": human.hair.as_dict(),
              "clothing": human.clothing.as_dict(),
              "keys": {k: round(human.keys[k].value, 4) for k in {**spec.get("body", {}), **spec.get("face", {})}
                       if human.keys.get(k) is not None}}
    checks = []

    def compare(label, wanted, got, tolerance):
        ok = got is not None and abs(float(wanted) - float(got)) <= tolerance
        checks.append({"field": label, "wanted": wanted, "actual": got, "ok": ok})

    if "years" in spec.get("age", {}):
        compare("age.years", spec["age"]["years"], actual["age"]["set"], 0)
    if "cm" in spec.get("height", {}):
        compare("height.cm", spec["height"]["cm"], actual["height_cm"], 1.5)
    for field, attr in SKIN_FIELDS.items():
        if field in spec.get("skin", {}):
            compare("skin." + field, spec["skin"][field], actual["skin"].get(attr), 0.01)
    for name, value in {**spec.get("body", {}), **spec.get("face", {})}.items():
        compare("key." + name, value, actual["keys"].get(name), 0.02)
    for field, category in (("head", "regular_hair"), ("eyebrows", "eyebrows")):
        for name, attr in HAIR_COLOR_FIELDS.items():
            if name in spec.get("hair", {}).get(field, {}):
                compare(f"hair.{field}.{name}", spec["hair"][field][name], actual["hair"][category].get(attr), 0.01)
    brows = spec.get("hair", {}).get("eyebrows", {}).get("style")
    if brows:
        selected = actual["hair"]["eyebrows"].get("set")
        checks.append({"field": "hair.eyebrows.style", "wanted": brows,
                       "actual": selected, "ok": brows == selected})
    for part in ("outfit", "footwear"):
        wanted = spec.get("clothing", {}).get(part, {}).get("item")
        if wanted:
            checks.append({"field": f"clothing.{part}", "wanted": wanted,
                           "actual": actual["clothing"][part].get("set"),
                           "ok": actual["clothing"][part].get("set") == wanted})
    for field in ("style",):
        wanted = spec.get("hair", {}).get("head", {}).get(field)
        if wanted:
            got = actual["hair"]["regular_hair"].get("set")
            checks.append({"field": "hair.head.style", "wanted": wanted, "actual": got,
                           "ok": isinstance(got, str) and got.replace("\\", "/") == wanted})
    return actual, checks


def render_preview(human, path, focus="full_body_front", resolution=384, samples=16):
    """Small Cycles thumbnail in the current scene. HG's own render_thumbnail needs a GUI window."""
    scene = bpy.context.scene
    rig = human.objects.rig
    cam_x, cam_y, lens, correction = FOCUS[focus]
    camera_data = bpy.data.cameras.new("HG_Preview_Camera")
    camera = bpy.data.objects.new("HG_Preview_Camera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = Vector((cam_x, cam_y, rig.dimensions[2])) + Vector(human.location)
    camera_data.lens = lens
    scene.camera = camera
    human.make_camera_look_at_human(camera, correction)
    lights = []
    for energy, location in ((100, (-0.3, -1, 2.2)), (10, (0.38, 0.7, 1.83)), (50, (0, -1.2, 0))):
        light_data = bpy.data.lights.new(f"HG_Preview_{energy}W", type="POINT")
        light_data.energy = energy
        light = bpy.data.objects.new(f"HG_Preview_{energy}W", light_data)
        light.location = Vector(location) + Vector(human.location)
        scene.collection.objects.link(light)
        lights.append(light)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("HG_Preview_World")
    scene.world.use_nodes = False
    scene.world.color = (0.35, 0.35, 0.37)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = resolution
    scene.render.image_settings.file_format = "JPEG"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    for obj in (camera, *lights):
        bpy.data.objects.remove(obj, do_unlink=True)
    scene.camera = None
    return path


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "human"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--spec", type=Path, action="append", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--content", type=Path, default=Path.home() / "HumGen3D")
    parser.add_argument("--preview", action="store_true", help="thumbnail only, no export")
    parser.add_argument("--thumbnail", action="store_true", help="also render a thumbnail for a final build")
    parser.add_argument("--bake-textures", action="store_true", help="bake skin/hair textures into the GLB")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    private_root = (ROOT / "var/hg-out").resolve()
    if not args.output.resolve().is_relative_to(private_root):
        parser.error("--output must remain inside this checkout's private var/hg-out directory")
    if not bpy.ops.preferences.addon_enable(module="HumGen3D") == {"FINISHED"}:
        raise RuntimeError("Could not enable HumGen3D")
    import HumGen3D
    from HumGen3D import Human
    from HumGen3D.backend import get_prefs

    get_prefs().filepath = str(args.content.resolve()) + "/"
    generator = runpy.run_path(str(HERE / "hg_generate.py"))
    build_extras = runpy.run_path(str(HERE / "build-extras-from-arkit.py"))["build_extras"]
    visemes = generator["CONTRACT"]["visemes"]
    args.output.mkdir(parents=True, exist_ok=True)
    report = {"blender": bpy.app.version_string, "humgen": ".".join(map(str, HumGen3D.__version__)),
              "exportPack": True, "specVersion": SPEC_VERSION, "mode": "preview" if args.preview else "final",
              "avatars": []}
    failed = False
    for spec_path in args.spec:
        spec, safety = make_safe(json.loads(spec_path.read_text()))
        canonical = json.dumps(spec, sort_keys=True)
        avatar_id = f"{spec.get('gender', 'human')}-{slug(spec.get('name', spec_path.stem))}-{hashlib.sha256(canonical.encode()).hexdigest()[:8]}"
        result = {"id": avatar_id, "spec": spec_path.name, "playback": "untested", "warnings": []}
        glb = args.output / f"{avatar_id}.glb"
        stage = args.output / f".{avatar_id}.partial.glb"
        try:
            if spec.get("specVersion") != SPEC_VERSION:
                raise ValueError(f"Unsupported specVersion {spec.get('specVersion')!r}; expected {SPEC_VERSION}")
            if any(args.output.glob(f"{avatar_id}.*")):
                raise FileExistsError(f"Result already exists for {avatar_id}. Choose a new output directory.")
            gender = spec["gender"]
            presets = sorted(set(Human.get_preset_options(gender)))
            base = spec.get("basePreset") or next((p for p in presets if p.endswith("Caucasian 1.json")), presets[0])
            if base not in presets:
                raise ValueError(f"basePreset not installed: {base}")
            clean_scene()
            human = Human.from_preset(base, prettify_eevee=False)
            print("AVARA_STAGE rigging", flush=True)
            applier = Applier(human, spec, result["warnings"]).run(args.preview)
            actual, checks = readback(human, spec)
            checks = safety + checks
            result["warnings"].extend(f"{n['field']}: {n['wanted']} -> {n['actual']} ({n['note']})" for n in safety)
            result.update({"basePreset": base, "readback": actual, "specChecks": checks,
                           "applyErrors": applier.errors})
            if applier.errors or not all(check["ok"] for check in checks):
                raise RuntimeError("Spec was not applied cleanly; see applyErrors and specChecks")
            if args.preview or args.thumbnail:
                preview = args.output / f"{avatar_id}.preview.jpg"
                print("AVARA_STAGE rendering", flush=True)
                render_preview(human, preview, spec.get("export", {}).get("previewFocus", "full_body_front"))
                result["preview"] = preview.name
            if args.preview:
                result["export"] = "preview"
            else:
                # glTF cannot carry particle hair: convert to HG haircards (skinned to the rig) first.
                quality = spec.get("export", {}).get("hairQuality", "medium")
                result["hairCards"] = []
                # HG exports the active brows as a skinned cap, even on bald presets.
                for category in ("regular_hair", "face_hair", "eyebrows"):
                    if category == "face_hair" and human.gender != "male":
                        continue
                    hair = getattr(human.hair, category)
                    if hair.modifiers:
                        hair.convert_to_haircards(quality=quality)
                        result["hairCards"].append(category)
                print("AVARA_STAGE exporting", flush=True)
                bake = args.bake_textures or spec.get("export", {}).get("bakeTextures", False)
                generator["export_human"](human, stage, bake, build_extras, lash_quality=quality)
                result.update(generator["inspect_glb"](stage, visemes))
                if result["eyelashes"]["blinkBound"]:
                    result["hairCards"].append("eyelashes")
                stage.rename(glb)
                result["file"] = glb.name
                result["sha256"] = hashlib.sha256(glb.read_bytes()).hexdigest()
                result["export"] = "pass"
            result["runtime"] = {k: spec[k] for k in ("animation", "expression", "pose") if k in spec}
        except Exception as error:  # noqa: BLE001
            traceback.print_exc()
            stage.unlink(missing_ok=True)
            result.update({"export": "fail", "error": str(error)})
        if result["export"] == "fail" or (not args.preview and any(
                not result.get(key, {}).get("pass") for key in ("skeleton", "arkit", "visemes"))):
            failed = True
        write_json(args.output / f"{avatar_id}.json", result)
        (args.output / f"{avatar_id}.spec.json").write_text(json.dumps(spec, indent=2) + "\n")
        report["avatars"].append(result)
        write_json(args.output / "batch.json", report)
    if failed:
        raise RuntimeError("A spec failed to apply, export or validate. See batch.json.")


if __name__ == "__main__":
    main()

