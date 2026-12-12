"""Extract the Mixamo/RPM rest frame (world rotation in glTF space) of every humanoid bone from a
reference Ready Player Me GLB. TalkingHead's poses and the Mixamo FBX clips set absolute local
bone rotations that assume these frames, so hg_generate.export_human re-rolls the HG game rig to
match them (keeping each HG bone's own direction, so the mesh does not move).

  python3 scripts/avatars/hg_make_rest_frames.py public/avatars/brunette.glb
Writes scripts/avatars/mixamo-rest-frames.json.
"""
import json
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[2]


def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]


source = Path(sys.argv[1])
data = source.read_bytes()
length = struct.unpack("<I", data[12:16])[0]
gltf = json.loads(data[20:20 + length])
nodes = gltf["nodes"]
joints = {i for skin in gltf.get("skins", []) for i in skin["joints"]}
frames = {}


def walk(index, parent):
    node = nodes[index]
    world = qmul(parent, node.get("rotation", [0, 0, 0, 1]))
    if index in joints:
        frames[node["name"].removeprefix("mixamorig")] = [round(x, 6) for x in world]
    for child in node.get("children", []):
        walk(child, world)


for root in gltf["scenes"][gltf.get("scene", 0)]["nodes"]:
    walk(root, [0, 0, 0, 1])
out = ROOT / "scripts/avatars/mixamo-rest-frames.json"
out.write_text(json.dumps({"source": source.name, "space": "glTF world (Y up), quaternion xyzw",
                           "frames": dict(sorted(frames.items()))}, indent=1) + "\n")
print(len(frames), "frames ->", out)
