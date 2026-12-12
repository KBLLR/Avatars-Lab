"""Dump Human Generator ground truth (as_dict, keys, option lists) for the Humans-on-Demand skill.

Run: Blender -b --factory-startup -noaudio --python scripts/avatars/hg_introspect.py -- --output var/hg-introspect
Reads HG content; writes only under var/hg-introspect/ of this checkout.
"""
import argparse
import json
from pathlib import Path
import sys
import traceback

import bpy


def safe(fn, default=None):
    try:
        return fn()
    except Exception as error:  # noqa: BLE001 - introspection must keep going
        return default if default is not None else {"error": f"{type(error).__name__}: {error}"[:200]}


def key_info(key):
    info = {"name": key.name, "category": key.category, "subcategory": key.subcategory,
            "type": type(key).__name__, "value": round(float(key.value), 5)}

    def limits():
        bpy_key = key.as_bpy()
        if hasattr(bpy_key, "slider_min"):
            return {"min": bpy_key.slider_min, "max": bpy_key.slider_max}
        prop = bpy_key.bl_rna.properties["value"]
        return {"min": prop.hard_min, "max": prop.hard_max, "soft_min": prop.soft_min, "soft_max": prop.soft_max}

    info["limits"] = safe(limits, {})
    return info


def options_by_category(content):
    categories = safe(lambda: list(content.get_categories()), [])
    result = {"categories": categories, "options": {}}
    result["options"]["All"] = safe(lambda: list(content.get_options()), [])
    for category in categories:
        if category != "All":
            result["options"][category] = safe(lambda c=category: list(content.get_options(category=c)), [])
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--content", type=Path, default=Path.home() / "HumGen3D")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    private_root = (Path(__file__).resolve().parents[2] / "var").resolve()
    if not args.output.resolve().is_relative_to(private_root):
        parser.error("--output must stay inside this checkout's var/ directory")
    args.output.mkdir(parents=True, exist_ok=True)
    if not bpy.ops.preferences.addon_enable(module="HumGen3D") == {"FINISHED"}:
        raise RuntimeError("Could not enable HumGen3D")
    import HumGen3D
    from HumGen3D import Human
    from HumGen3D.backend import get_prefs

    get_prefs().filepath = str(args.content.resolve()) + "/"
    dump = {"humgen": ".".join(map(str, HumGen3D.__version__)), "blender": bpy.app.version_string,
            "presets": {}, "humans": {}}
    for gender in ("female", "male"):
        dump["presets"][gender] = {
            "categories": safe(lambda g=gender: list(Human.get_categories(g)), []),
            "options": safe(lambda g=gender: list(Human.get_preset_options(g)), []),
        }
    for gender in ("female", "male"):
        options = dump["presets"][gender]["options"]
        if not isinstance(options, list) or not options:
            continue
        for index, preset in enumerate(options[:2] if gender == "female" else options[:1]):
            label = f"{gender}-{index}"
            try:
                bpy.ops.object.select_all(action="SELECT")
                bpy.ops.object.delete(use_global=False)
                human = Human.from_preset(preset, prettify_eevee=False)
                entry = {"preset": preset, "gender": human.gender, "as_dict": human.as_dict()}
                entry["keys"] = [key_info(key) for key in human.keys]
                entry["height_cm"] = safe(lambda: human.height.centimeters)
                entry["age_set"] = safe(lambda: human.age._current)
                if index == 0:
                    pcolls = {
                        "hair.regular_hair": human.hair.regular_hair,
                        "hair.eyebrows": human.hair.eyebrows,
                        "clothing.outfit": human.clothing.outfit,
                        "clothing.footwear": human.clothing.footwear,
                        "clothing.outfit.pattern": human.clothing.outfit.pattern,
                        "skin.texture": human.skin.texture,
                        "expression": human.expression,
                        "pose": human.pose,
                    }
                    if human.gender == "male":
                        pcolls["hair.face_hair"] = human.hair.face_hair
                    entry["pcoll"] = {name: options_by_category(obj) for name, obj in pcolls.items()}
                    # clothing colour control sockets of the first outfit and footwear
                    sockets = {}
                    for part, content in (("outfit", human.clothing.outfit), ("footwear", human.clothing.footwear)):
                        opts = entry["pcoll"][f"clothing.{part}"]["options"].get("All", [])
                        if not isinstance(opts, list) or not opts:
                            continue
                        content.set(opts[0])
                        found = {}
                        for obj in content.objects:
                            mat = obj.data.materials[0] if obj.data.materials else None
                            node = mat.node_tree.nodes.get("HG_Control") if mat and mat.node_tree else None
                            if node:
                                for socket in node.inputs:
                                    value = getattr(socket, "default_value", None)
                                    try:
                                        value = [round(float(x), 4) for x in value]
                                    except TypeError:
                                        value = round(float(value), 4) if isinstance(value, (int, float)) else str(type(value))
                                    found[socket.name] = value
                        sockets[part] = {"first_option": opts[0], "control_sockets": found}
                    luma = {}
                    for option in entry["pcoll"]["skin.texture"]["options"].get("Default 1K", []):
                        def measure(path=option):
                            image = bpy.data.images.load(str(args.content / path), check_existing=False)
                            width, height = image.size
                            buffer = [0.0] * (width * height * 4)
                            image.pixels.foreach_get(buffer)
                            step = 4 * max(1, (width * height) // 4096)
                            samples = [buffer[i:i + 3] for i in range(0, len(buffer) - 3, step)]
                            bpy.data.images.remove(image)
                            mean = [sum(c[k] for c in samples) / len(samples) for k in range(3)]
                            return [round(v, 4) for v in mean] + [round(0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2], 4)]
                        luma[option] = safe(measure)
                    entry["skin_texture_mean_rgb_luma"] = luma
                    entry["clothing_control"] = sockets
                    entry["after_clothing_as_dict"] = human.as_dict()["clothing"]
                    entry["settable_attrs"] = {
                        "hair.regular_hair": sorted(n for n in dir(human.hair.regular_hair) if not n.startswith("_"))[:80],
                        "skin": sorted(n for n in dir(human.skin) if not n.startswith("_")),
                        "eyes": sorted(n for n in dir(human.eyes) if not n.startswith("_")),
                        "height": sorted(n for n in dir(human.height) if not n.startswith("_")),
                        "age": sorted(n for n in dir(human.age) if not n.startswith("_")),
                        "expression": sorted(n for n in dir(human.expression) if not n.startswith("_")),
                        "animation": sorted(n for n in dir(human.animation) if not n.startswith("_")),
                    }
                dump["humans"][label] = entry
            except Exception:  # noqa: BLE001
                dump["humans"][label] = {"preset": preset, "error": traceback.format_exc()[-1500:]}
    (args.output / "introspect.json").write_text(json.dumps(dump, indent=1, default=str))
    print("INTROSPECT_DONE", args.output)


if __name__ == "__main__":
    main()

