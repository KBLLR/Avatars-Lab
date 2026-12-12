"""Sweep Human Generator body/face keys, age and height from min to max and render small cells.

Headless, one Blender session per gender, one human reused (keys reset after every row):
  Blender -b --factory-startup -noaudio --python scripts/avatars/hg_range_sweep.py -- --gender male --output var/hg-range-sweep

Writes <output>/<gender>/<row>/<index>.png plus <output>/<gender>/manifest.json. Contact sheets are
built afterwards by scripts/avatars/hg_range_sheets.py (system python with PIL). Output stays in var/ (private).
"""
import argparse
import json
from pathlib import Path
import sys
import time

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
STEPS = 7

args = argparse.ArgumentParser()
args.add_argument("--gender", choices=("female", "male"), required=True)
args.add_argument("--output", type=Path, required=True)
args.add_argument("--only", default="", help="comma-separated row filter (debug)")
args = args.parse_args(sys.argv[sys.argv.index("--") + 1:])
out = (args.output / args.gender).resolve()
assert out.is_relative_to((ROOT / "var").resolve()), "output must stay under var/"
out.mkdir(parents=True, exist_ok=True)

bpy.ops.preferences.addon_enable(module="HumGen3D")
from HumGen3D import Human  # noqa: E402
from HumGen3D.backend import get_prefs  # noqa: E402

get_prefs().filepath = str(Path.home() / "HumGen3D") + "/"
vocab = json.loads((ROOT / "docs/skills/humans-on-demand/vocabulary.json").read_text())
face_keys = set()
for entry in vocab["entries"]:
    for part in [entry.get("set") or {}, *(entry.get("setByGender") or {}).values()]:
        face_keys |= set((part.get("face") or {}).keys())

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
presets = sorted(set(Human.get_preset_options(args.gender)))
base = next((p for p in presets if p.endswith("Caucasian 1.json")), presets[0])
human = Human.from_preset(base, prettify_eevee=False)
scene = bpy.context.scene
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_cavity = True
scene.render.image_settings.file_format = "PNG"
if scene.world is None:
    scene.world = bpy.data.worlds.new("Sweep")
scene.world.color = (0.62, 0.62, 0.64)
camera = bpy.data.objects.new("SweepCam", bpy.data.cameras.new("SweepCam"))
scene.collection.objects.link(camera)
scene.camera = camera


def shoot(path, focus):
    rig = human.objects.rig
    top = rig.dimensions[2]
    if focus == "body":
        scene.render.resolution_x, scene.render.resolution_y = 160, 300
        camera.data.lens = 72
        camera.location = Vector((0, -4.4, top * 0.55)) + Vector(human.location)
        camera.rotation_euler = (1.5708, 0, 0)
        camera.data.shift_y = 0.0
    else:
        scene.render.resolution_x, scene.render.resolution_y = 170, 170
        camera.data.lens = 135
        camera.location = Vector((0.55, -1.25, top - 0.11)) + Vector(human.location)
        camera.rotation_euler = (1.5708, 0, 0.42)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


rows = []
keys = {key.name: key for key in human.keys}
for key in human.keys:
    if key.category == "body_proportions" or key.name in face_keys:
        if key.name.startswith("aged_") or key.name.startswith("height_"):
            continue
        rows.append(("body" if key.category == "body_proportions" else "face", key.name))
rows = sorted(set(rows), key=lambda row: (row[0] != "body", row[1].lower()))
only = {name for name in args.only.split(",") if name}
manifest = {"gender": args.gender, "base": base, "rows": []}
started = time.time()

for kind, name in [("special", "age"), ("special", "height")] + rows:
    if only and name not in only:
        continue
    folder = out / name.replace(" ", "_")
    folder.mkdir(exist_ok=True)
    cells = []
    if name == "age":
        values = [20, 28, 36, 45, 53, 62, 70]
    elif name == "height":
        values = [150, 158, 167, 175, 183, 192, 200]
    else:
        key = keys[name]
        lo = getattr(key, "soft_min", None)
        hi = getattr(key, "soft_max", None)
        limits = key.limits if hasattr(key, "limits") else None
        lo = -2.0 if lo is None else lo
        hi = 2.0 if hi is None else hi
        values = [round(lo + (hi - lo) * i / (STEPS - 1), 3) for i in range(STEPS)]
        if 0.0 not in values and lo < 0 < hi:
            values[STEPS // 2] = 0.0
        original = key.value
    for index, value in enumerate(values):
        if name == "age":
            human.age.set(int(value))
        elif name == "height":
            human.height.set(float(value))
        else:
            key.value = float(value)
        path = folder / f"{index}.png"
        shoot(path, "face" if kind == "face" else "body")
        cells.append({"value": value, "file": str(path.relative_to(out))})
    if name == "age":
        human.age.set(30)
    elif name == "height":
        human.height.set(175.0 if args.gender == "male" else 165.0)
    else:
        key.value = original
    manifest["rows"].append({"kind": kind, "key": name, "cells": cells})
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"SWEEP {args.gender} {name} done {time.time() - started:.0f}s", flush=True)
print("SWEEP COMPLETE", args.gender, len(manifest["rows"]), "rows", f"{time.time() - started:.0f}s", flush=True)
