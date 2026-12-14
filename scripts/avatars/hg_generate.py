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
    # Check motion on the lash mesh itself. Body blink keys alone are insufficient.
    lashes = [n for n in nodes if "mesh" in n and "eyelash" in n.get("name", "").lower()]
    blink_keys = ("eyeBlinkLeft", "eyeBlinkRight", "eyesClosed")
    bound = [n["name"] for n in lashes if "skin" in n and
             all(n["name"] in moving_where.get(key, ()) for key in blink_keys)]
    if not lashes or len(bound) != len(lashes):
        raise ValueError("Missing skinned eyelashes with moving left, right and combined blink targets")
    return {
        "eyelashes": {"meshes": bound, "blinkBound": bool(bound)},
        "skeleton": {"pass": armature and not missing_bones, "armature": armature, "missing": missing_bones},
        "arkit": {"pass": not missing_arkit, "present": len(set(CONTRACT["arkit"]) & morphs),
                  "missing": missing_arkit, "tongueOutMeshes": sorted(tongue_meshes)},
        "visemes": {"pass": not (missing_visemes or zero_visemes) and distinct == len(visemes) and th_tongue,
                    "nonZero": len(set(visemes) & moving), "distinct": distinct, "thTongue": th_tongue,
                    "missing": missing_visemes, "zeroOrUnknown": zero_visemes},
        "textures": {"embeddedImages": len(gltf.get("images", []))},
    }


REST_FRAMES = json.loads((Path(__file__).resolve().parent / "mixamo-rest-frames.json").read_text())["frames"]
# TalkingHead drives these morphs itself; everything else on an exported mesh is either a static
# fit (baked below) or a Blender-driver corrective that no glTF viewer can drive.
KEEP_MORPHS_EXTRA = {"mouthOpen", "mouthSmile", "eyesClosed", "eyesLookUp", "eyesLookDown"}


def realign_rig_to_mixamo(rig):
    """Re-roll every game-rig bone so its rest frame matches the Mixamo/RPM convention.

    TalkingHead poses and Mixamo FBX clips write absolute local rotations that assume Mixamo bone
    frames. HG's game rig keeps Blender rolls, so those rotations twisted the shoulders into spikes
    and turned the thighs 180 degrees (hip gaps). Each bone keeps its own head and direction (the
    mesh does not move); only the roll around the bone changes, chosen as the minimal swing of the
    reference frame onto the HG bone direction. Frames are glTF world space: glTF = C @ Blender.
    """
    from mathutils import Matrix, Quaternion, Vector

    to_gltf = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))
    from_gltf = to_gltf.inverted()
    world = rig.matrix_world.to_3x3().normalized()
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    changed = 0
    try:
        for bone in rig.data.edit_bones:
            frame = REST_FRAMES.get(bone.name)
            if frame is None:
                continue
            reference = Quaternion((frame[3], frame[0], frame[1], frame[2])).to_matrix()
            direction = (to_gltf @ world @ (bone.tail - bone.head)).normalized()
            swing = (reference @ Vector((0, 1, 0))).rotation_difference(direction).to_matrix()
            rotation = world.inverted() @ from_gltf @ swing @ reference
            length = bone.length
            bone.matrix = Matrix.Translation(bone.head) @ rotation.to_4x4()
            bone.length = length
            changed += 1
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
    return changed


BAKE_MORPHS = {"Body Proportions", "eyeball_size"}


CLOTH_INFLATE_M = 0.005  # push fitted clothes out along their normals: the body (black under clothing) must not poke through when TalkingHead poses the arms


def bake_static_morphs_in_glb(path, keep):
    """Fold static morph targets into the base mesh of an exported GLB and drop driver correctives.

    HG fits clothes to the body through a 'Body Proportions' shape key left at 1.0 (and eyes
    through 'eyeball_size'); glTF exports them as morph targets with a default weight. TalkingHead
    resets every morph influence to 0 on load, so the clothes shrank back to their unfitted shape
    and the body, whose baked skin is black under clothing, poked through (the black patches).
    Folding the weighted target into POSITION/NORMAL reproduces exactly what a plain glTF viewer
    shows. cor_* correctives need Blender drivers no viewer has, so they are dropped.
    """
    import numpy as np

    data = bytearray(path.read_bytes())
    json_length = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + json_length])
    bin_offset = 20 + json_length + 8
    accessors, views = gltf["accessors"], gltf["bufferViews"]

    def read(index):
        accessor = accessors[index]
        out = np.zeros((accessor["count"], 3), dtype=np.float32)
        if "bufferView" in accessor:
            view = views[accessor["bufferView"]]
            start = bin_offset + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
            out[:] = np.frombuffer(data, dtype=np.float32, count=accessor["count"] * 3, offset=start).reshape(-1, 3)
        sparse = accessor.get("sparse")
        if sparse:
            iv, vv = views[sparse["indices"]["bufferView"]], views[sparse["values"]["bufferView"]]
            itype = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32}[sparse["indices"]["componentType"]]
            idx = np.frombuffer(data, dtype=itype, count=sparse["count"],
                                offset=bin_offset + iv.get("byteOffset", 0) + sparse["indices"].get("byteOffset", 0))
            val = np.frombuffer(data, dtype=np.float32, count=sparse["count"] * 3,
                                offset=bin_offset + vv.get("byteOffset", 0) + sparse["values"].get("byteOffset", 0))
            out[idx.astype(np.int64)] = val.reshape(-1, 3)
        return out

    def write(index, values):
        accessor = accessors[index]
        view = views[accessor["bufferView"]]
        assert view.get("byteStride", 12) == 12 and "sparse" not in accessor
        start = bin_offset + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        data[start:start + values.nbytes] = values.astype(np.float32).tobytes()

    report = {}
    fitted_shirt = any("tshirt" in material.get("name", "").lower() for material in gltf.get("materials", []))
    for mesh in gltf.get("meshes", []):
        names = mesh.get("extras", {}).get("targetNames", [])
        if not names:
            continue
        weights = mesh.get("weights", [0.0] * len(names))
        drop = [i for i, name in enumerate(names) if name not in keep and (name in BAKE_MORPHS or name.startswith("cor_"))]
        if not drop:
            continue
        for primitive in mesh["primitives"]:
            targets = primitive.get("targets", [])
            for attribute in ("POSITION", "NORMAL"):
                if attribute not in primitive["attributes"]:
                    continue
                base_index = primitive["attributes"][attribute]
                base = read(base_index)
                changed = False
                for i in drop:
                    if weights[i] and attribute in targets[i]:
                        base += weights[i] * read(targets[i][attribute])
                        changed = True
                material_id = primitive.get("material")
                material = gltf["materials"][material_id].get("name", "").lower() if material_id is not None else ""
                if fitted_shirt and attribute == "POSITION" and material.endswith("_skin") and "NORMAL" in primitive["attributes"]:
                    height = (base[:, 1] - base[:, 1].min()) / max(float(np.ptp(base[:, 1])), 1e-8)
                    width = np.abs(base[:, 0]) / max(float(np.abs(base[:, 0]).max()), 1e-8)
                    # Taper the hidden skin inward under the opaque armhole.
                    # Keep the collar, exposed arm, and center chest unchanged.
                    vertical = np.clip(1 - np.abs(height - .759) / .053, 0, 1)
                    lateral = np.clip(1 - np.abs(width - .34) / .155, 0, 1)
                    normal = read(primitive["attributes"]["NORMAL"])
                    base -= normal * (.034 * vertical * lateral)[:, None]
                    changed = True
                if not changed:
                    continue
                if attribute == "POSITION" and any(names[i] == "Body Proportions" and weights[i] for i in drop) and "NORMAL" in primitive["attributes"]:
                    normals = read(primitive["attributes"]["NORMAL"])
                    for i in drop:
                        if weights[i] and "NORMAL" in targets[i]:
                            normals = normals + weights[i] * read(targets[i]["NORMAL"])
                    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
                    if "tshirt" in material:
                        # Give the shoulders and armholes room to bend while
                        # retaining the original clearance at the shirt hem.
                        height = base[:, 1]
                        fraction = (height - height.min()) / max(float(np.ptp(height)), 1e-8)
                        shoulder = np.clip((fraction - .38) / .32, 0, 1)
                        base += normals * (CLOTH_INFLATE_M + .007 * shoulder[:, None])
                    else:
                        base += normals * CLOTH_INFLATE_M
                if attribute == "NORMAL":
                    base /= np.maximum(np.linalg.norm(base, axis=1, keepdims=True), 1e-8)
                else:
                    accessors[base_index]["min"] = base.min(axis=0).tolist()
                    accessors[base_index]["max"] = base.max(axis=0).tolist()
                write(base_index, base)
            primitive["targets"] = [t for i, t in enumerate(targets) if i not in drop]
            if not primitive["targets"]:
                primitive.pop("targets")
        report[mesh.get("name")] = [f"{'baked' if weights[i] else 'dropped'} {names[i]}" for i in drop]
        mesh["extras"]["targetNames"] = [n for i, n in enumerate(names) if i not in drop]
        mesh["weights"] = [w for i, w in enumerate(weights) if i not in drop]
        if not mesh["weights"]:
            mesh.pop("weights")
            mesh["extras"].pop("targetNames")
    # HG collapses the outer layer into EyesInner when baking and zeros
    # specular. Restore a smooth tear film without flattening the iris maps.
    for material in gltf.get("materials", []):
        if not material.get("name", "").endswith("_EyesInner"):
            continue
        extensions = material.setdefault("extensions", {})
        extensions.setdefault("KHR_materials_specular", {})["specularFactor"] = 0.32
        extensions["KHR_materials_clearcoat"] = {"clearcoatFactor": 0.7, "clearcoatRoughnessFactor": 0.17}
        for key in ("KHR_materials_specular", "KHR_materials_clearcoat"):
            if key not in gltf.setdefault("extensionsUsed", []):
                gltf["extensionsUsed"].append(key)
    blob = json.dumps(gltf, separators=(",", ":")).encode()
    blob += b" " * (-len(blob) % 4)
    binary = data[20 + json_length:]
    out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(blob) + len(binary)) + struct.pack("<I4s", len(blob), b"JSON") + blob + binary
    path.write_bytes(out)
    return report


def align_eye_keys(blocks):
    # prepare_for_arkit only expands suffixes on the body. The separate
    # skinned strips need identical names before we build eyesClosed.
    for key in blocks:
        if key.name.endswith(("_L", "_R")):
            name = key.name[:-2] + ("Left" if key.name.endswith("_L") else "Right")
            if name in CONTRACT["arkit"] and name.startswith(("eye", "cheekSquint", "brow")) and not blocks.get(name):
                key.name = name


def export_human(human, stage, bake_textures, build_extras, lash_quality="medium"):
    """Facial rig, ARKit keys, Mixamo game rig, tongue rename, Oculus visemes, GLB export.

    Shared with hg_build_from_spec.py (loaded through runpy). Expects a human whose
    appearance is already final.
    """
    from HumGen3D.human.process.game_rig import convert_to_game_rig

    lashes = human.hair.eyelashes
    if not lashes.modifiers:
        raise ValueError("This HG preset is missing its eyelash system")
    lashes.convert_to_haircards(quality=lash_quality)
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
        if blocks and ("eyelash" in obj.name.lower() or "brows" in obj.name.lower()):
            align_eye_keys(blocks)
        if blocks and blocks.get("tongue_out") and not blocks.get("tongueOut"):
            blocks["tongue_out"].name = "tongueOut"
    build_extras(bpy.context.scene.objects, include_visemes=True)
    print("HG_EXPORT_FIX realigned bones:", realign_rig_to_mixamo(human.objects.rig), flush=True)
    if bake_textures:
        from HumGen3D.human.process.settings import TextureBakeSettings

        # Keep the scalp cap as geometry. Very short buzzcuts can have no cards
        # at all, so compositing then removing the cap can erase the hairstyle.
        settings = TextureBakeSettings(haircap_in_skin=False)
        human.process.bake_textures(settings=settings, folder=str(Path(stage).parent))
    human.export.to_glb(filepath=str(stage), bake_textures=False)
    keep = set(CONTRACT["arkit"]) | set(CONTRACT["visemes"]) | KEEP_MORPHS_EXTRA
    print("HG_EXPORT_FIX morphs:", bake_static_morphs_in_glb(Path(stage), keep), flush=True)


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
