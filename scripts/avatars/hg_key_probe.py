"""Probe what each HG body/face key does to the body mesh (extent change of the affected vertices at +1).

Writes var/hg-introspect/key-probe.json. Used to ground the sign of vocabulary values.
"""
import json
from pathlib import Path
import sys

import bpy
import numpy as np

out = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
assert out.is_relative_to((Path(__file__).resolve().parents[2] / "var").resolve())
bpy.ops.preferences.addon_enable(module="HumGen3D")
from HumGen3D import Human
from HumGen3D.backend import get_prefs

get_prefs().filepath = str(Path.home() / "HumGen3D") + "/"
human = Human.from_preset("models/female/Caucasian presets/Caucasian 1.json", prettify_eevee=False)
body = human.objects.body


def coords():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = body.evaluated_get(depsgraph).to_mesh()
    array = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", array)
    body.evaluated_get(depsgraph).to_mesh_clear()
    return array.reshape(-1, 3)


report = {}
for key in list(human.keys):
    if key.category not in ("body_proportions", "face_proportions", "face_presets", "special") or key.name in report:
        continue
    original = key.value
    base = coords()
    try:
        key.value = 1.0
        moved = coords()
    except Exception as error:  # noqa: BLE001
        report[key.name] = {"error": str(error)[:120]}
        continue
    finally:
        key.value = original
    delta = moved - base
    magnitude = np.linalg.norm(delta, axis=1)
    mask = magnitude > 1e-4
    if not mask.any():
        report[key.name] = {"affectedVertices": 0}
        continue
    before, after = base[mask], moved[mask]
    report[key.name] = {
        "affectedVertices": int(mask.sum()), "maxMove_m": round(float(magnitude.max()), 4),
        "region_center_xyz": [round(float(v), 3) for v in before.mean(axis=0)],
        "extent_change_xyz": [round(float(v), 4) for v in (after.max(axis=0) - after.min(axis=0)) - (before.max(axis=0) - before.min(axis=0))],
        "mean_shift_xyz": [round(float(v), 4) for v in delta[mask].mean(axis=0)],
    }
out.mkdir(parents=True, exist_ok=True)
(out / "key-probe.json").write_text(json.dumps(report, indent=1))
print("PROBE_DONE", len(report))

