"""Generate private TalkingHead candidates using the installed HumGen3D API."""
import argparse
import hashlib
import json
from pathlib import Path
import random
import re
import runpy
import struct
import sys
import traceback

import bpy

CONTRACT = json.loads(Path(__file__).with_name("hg-contract.json").read_text())


def write_json(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, indent=2) + "\n")
    temporary.replace(path)


def inspect_glb(path, visemes):
    with path.open("rb") as stream:
        magic, version, _, size, chunk = struct.unpack("<4sIIII", stream.read(20))
        if (magic, version, chunk) != (b"glTF", 2, 0x4E4F534A):
            raise ValueError("Invalid GLB JSON header")
        gltf = json.loads(stream.read(size))
    nodes = gltf.get("nodes", [])
    joints = {nodes[i].get("name") for skin in gltf.get("skins", []) for i in skin["joints"]}
    mesh_nodes = {node["mesh"]: node.get("name") for node in nodes if "mesh" in node}
    morphs, moving, where, moving_where, prints = set(), set(), {}, {}, {}
    for index, mesh in enumerate(gltf.get("meshes", [])):
        label = mesh_nodes.get(index) or mesh.get("name")
        names = mesh.get("extras", {}).get("targetNames", [])
        for primitive in mesh.get("primitives", []):
            for name, target in zip(names, primitive.get("targets", [])):
                morphs.add(name)
                where.setdefault(name, set()).add(label)
                accessor = gltf["accessors"][target["POSITION"]] if "POSITION" in target else {}
                bounds = accessor.get("min", []) + accessor.get("max", [])
                prints.setdefault(name, []).append((label, tuple(round(x, 5) for x in bounds)))
                if any(abs(x) > 1e-8 for x in bounds):
                    moving.add(name)
                    moving_where.setdefault(name, set()).add(label)
    missing_bones = sorted(set(CONTRACT["bones"]) - joints)
    missing_arkit = sorted(set(CONTRACT["arkit"]) - morphs)
    missing_visemes = sorted(set(visemes) - morphs)
    zero_visemes = sorted((set(visemes) & morphs) - moving)
    distinct = len({tuple(sorted(prints[name])) for name in visemes if name in prints})
    tongue_meshes = where.get("tongueOut", set())
    th_tongue = bool(moving_where.get("viseme_TH", set()) & moving_where.get("tongueOut", set()))
    armature = any(node.get("name") == "Armature" for node in nodes)
    return {
        "skeleton": {"pass": armature and not missing_bones, "armature": armature, "missing": missing_bones},
        "arkit": {"pass": not missing_arkit, "present": len(set(CONTRACT["arkit"]) & morphs),
                  "missing": missing_arkit, "tongueOutMeshes": sorted(tongue_meshes)},
        "visemes": {"pass": not (missing_visemes or zero_visemes) and distinct == len(visemes) and th_tongue,
                    "nonZero": len(set(visemes) & moving), "distinct": distinct, "thTongue": th_tongue,
                    "missing": missing_visemes, "zeroOrUnknown": zero_visemes},
        "textures": {"embeddedImages": len(gltf.get("images", []))},
    }


def export_human(human, stage, bake_textures, build_extras):
    """Facial rig, ARKit keys, Mixamo game rig, tongue rename, Oculus visemes, GLB export.

    Shared with hg_build_from_spec.py (loaded through runpy). Expects a human whose
    appearance is already final.
    """
    from HumGen3D.human.process.game_rig import convert_to_game_rig

    human.expression.load_facial_rig()
    bpy.context.view_layer.objects.active = human.objects.rig
    bpy.ops.hg3d.prepare_for_arkit(suffix="long")
    convert_to_game_rig(human, bpy.context, preset="mixamo")
    human.objects.rig.name = "Armature"
    for bone in human.objects.rig.data.bones:
        bone.name = bone.name.removeprefix("mixamorig:")
    # HG ships the tongue shapes as tongue_out/up/down/... on the teeth mesh. ARKit expects
    # tongueOut. Rename on this throwaway scene copy only; TalkingHead matches morphs by name
    # across every mesh, so the key can stay on the teeth mesh.
    for obj in bpy.context.scene.objects:
        blocks = getattr(getattr(getattr(obj, "data", None), "shape_keys", None), "key_blocks", None)
        if blocks and blocks.get("tongue_out") and not blocks.get("tongueOut"):
            blocks["tongue_out"].name = "tongueOut"
    build_extras(bpy.context.scene.objects, include_visemes=True)
    human.export.to_glb(filepath=str(stage), bake_textures=bake_textures)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--content", type=Path, default=Path.home() / "HumGen3D")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--gender", choices=("female", "male"), default="female")
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--preset", action="append")
    parser.add_argument("--bake-textures", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    private_root = Path(__file__).resolve().parents[2] / "var/hg-out"
    if not args.output.resolve().is_relative_to(private_root.resolve()):
        parser.error("--output must remain inside this checkout’s private var/hg-out directory")
    if args.count < 1:
        parser.error("--count must be positive")
    pack = args.content / "content_packs/HG_Export.json"
    if not pack.is_file() or not (args.content / "process/game_rig_presets.json").is_file():
        raise FileNotFoundError("HG_Export content and game rig presets are required")
    if not bpy.ops.preferences.addon_enable(module="HumGen3D") == {"FINISHED"}:
        raise RuntimeError("Could not enable HumGen3D")
    import HumGen3D
    from HumGen3D import Human
    from HumGen3D.backend import get_prefs
    get_prefs().filepath = str(args.content.resolve()) + "/"
    presets = sorted(set(Human.get_preset_options(args.gender)))
    if not args.preset and args.count > len(presets):
        raise ValueError(f"Requested {args.count} presets but only {len(presets)} are installed")
    chosen = args.preset or presets[:args.count]
    if not chosen or not set(chosen) <= set(presets):
        raise ValueError("Requested preset is not in the installed HG preset list")
    helpers = runpy.run_path(str(Path(__file__).with_name("build-extras-from-arkit.py")))
    visemes = CONTRACT["visemes"]
    report = {"blender": bpy.app.version_string, "humgen": ".".join(map(str, HumGen3D.__version__)),
              "exportPack": True, "availablePresets": len(presets), "avatars": []}
    args.output.mkdir(parents=True, exist_ok=True)
    for preset in dict.fromkeys(chosen):
        slug = re.sub(r"[^a-z0-9]+", "-", Path(preset).stem.lower()).strip("-")
        avatar_id = f"{args.gender}-{slug}-{hashlib.sha256(preset.encode()).hexdigest()[:8]}"
        result = {"id": avatar_id, "preset": preset, "playback": "untested"}
        stage = args.output / f".{avatar_id}.partial.glb"
        output = args.output / f"{avatar_id}.glb"
        if stage.exists() or output.exists() or output.with_suffix(".json").exists():
            raise FileExistsError(f"Result already exists for {avatar_id}. Choose a new output directory.")
        try:
            bpy.ops.object.select_all(action="SELECT")
            bpy.ops.object.delete(use_global=False)
            random.seed(preset)
            human = Human.from_preset(preset, prettify_eevee=False)
            export_human(human, stage, args.bake_textures, helpers["build_extras"])
            result.update(inspect_glb(stage, visemes))
            stage.rename(output)
            result["file"] = output.name
            result["export"] = "pass"
        except Exception as error:
            traceback.print_exc()
            stage.unlink(missing_ok=True)
            result.update({"export": "fail", "error": str(error)})
        write_json(args.output / f"{avatar_id}.json", result)
        report["avatars"].append(result)
        write_json(args.output / "batch.json", report)
    if any(row["export"] == "fail" or any(not row[key]["pass"] for key in ("skeleton", "arkit", "visemes"))
           for row in report["avatars"]):
        raise RuntimeError("An avatar failed export or structural validation. See batch.json.")


if __name__ == "__main__":
    main()
