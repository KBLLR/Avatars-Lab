"""Exercise HG eyelash blink alignment, GLB inspection and eye clearcoat restoration without Blender."""
import json
from pathlib import Path
import runpy
import struct
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

with patch.dict(sys.modules, {"bpy": Mock()}):
    generator = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/avatars/hg_generate.py"))


def write_glb(path, gltf, binary=b""):
    blob = json.dumps(gltf, separators=(",", ":")).encode()
    blob += b" " * (-len(blob) % 4)
    binary += b"\x00" * (-len(binary) % 4)
    total = 12 + 8 + len(blob) + (8 + len(binary) if binary else 0)
    header = struct.pack("<4sII", b"glTF", 2, total)
    chunks = struct.pack("<I4s", len(blob), b"JSON") + blob
    if binary:
        chunks += struct.pack("<I4s", len(binary), b"BIN\x00") + binary
    path.write_bytes(header + chunks)


class FakeBlocks(list):
    def get(self, name):
        return next((item for item in self if item.name == name), None)


class EyePipelineTests(unittest.TestCase):
    def test_align_eye_keys_expands_left_right_suffixes_without_clobbering(self):
        blocks = FakeBlocks([
            SimpleNamespace(name="eyeBlink_L"),
            SimpleNamespace(name="eyeBlink_R"),
            SimpleNamespace(name="cheekSquint_L"),
            SimpleNamespace(name="browDown_R"),
            SimpleNamespace(name="eyeWide_L"),
            SimpleNamespace(name="eyeWideLeft"),
            SimpleNamespace(name="jawOpen_L"),
        ])
        generator["align_eye_keys"](blocks)
        self.assertEqual(
            [item.name for item in blocks],
            ["eyeBlinkLeft", "eyeBlinkRight", "cheekSquintLeft", "browDownRight", "eyeWide_L", "eyeWideLeft", "jawOpen_L"],
        )

    def test_inspect_glb_requires_skinned_moving_eyelashes(self):
        visemes = ("viseme_sil", "viseme_TH")
        names = ["eyeBlinkLeft", "eyeBlinkRight", "eyesClosed", "tongueOut", *visemes]
        moving = {"min": [0, -0.01, 0], "max": [0, 0, 0]}
        static = {"min": [0, 0, 0], "max": [0, 0, 0]}

        def build_gltf(lash_node, lash_targets):
            return {
                "asset": {"version": "2.0"},
                "nodes": [
                    {"name": "Armature"},
                    {"name": "HG_Body", "mesh": 0, "skin": 0},
                    *([lash_node] if lash_node else []),
                ],
                "skins": [{"joints": [0]}],
                "accessors": [moving, static],
                "meshes": [
                    {
                        "name": "HG_Body",
                        "extras": {"targetNames": names},
                        "primitives": [{"targets": [{"POSITION": 0} for _ in names]}],
                    },
                    *(
                        [{
                            "name": "HG_Haircap_Eyelashes",
                            "extras": {"targetNames": list(lash_targets.keys())},
                            "primitives": [{"targets": [{"POSITION": v} for v in lash_targets.values()]}],
                        }]
                        if lash_node else []
                    ),
                ],
            }

        with tempfile.TemporaryDirectory() as tmp:
            ok_path = Path(tmp) / "ok.glb"
            write_glb(
                ok_path,
                build_gltf(
                    {"name": "HG_Haircap_Eyelashes", "mesh": 1, "skin": 0},
                    {"eyeBlinkLeft": 0, "eyeBlinkRight": 0, "eyesClosed": 0},
                ),
            )
            report = generator["inspect_glb"](ok_path, visemes)
            self.assertEqual(report["eyelashes"], {"meshes": ["HG_Haircap_Eyelashes"], "blinkBound": True})

            for label, node, targets in [
                ("missing_lashes", None, {}),
                ("unskinned", {"name": "HG_Haircap_Eyelashes", "mesh": 1}, {"eyeBlinkLeft": 0, "eyeBlinkRight": 0, "eyesClosed": 0}),
                ("static_right_blink", {"name": "HG_Haircap_Eyelashes", "mesh": 1, "skin": 0}, {"eyeBlinkLeft": 0, "eyeBlinkRight": 1, "eyesClosed": 0}),
            ]:
                bad_path = Path(tmp) / f"{label}.glb"
                write_glb(bad_path, build_gltf(node, targets))
                with self.subTest(case=label):
                    with self.assertRaisesRegex(ValueError, "Missing skinned eyelashes"):
                        generator["inspect_glb"](bad_path, visemes)

    def test_bake_static_morphs_restores_eye_specular_and_clearcoat(self):
        gltf = {
            "asset": {"version": "2.0"},
            "accessors": [],
            "bufferViews": [],
            "meshes": [],
            "materials": [
                {"name": "Armature_EyesInner", "extensions": {"KHR_materials_specular": {"specularFactor": 0}}},
                {"name": "Armature_Skin", "extensions": {"KHR_materials_specular": {"specularFactor": 0.1}}},
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "eyes.glb"
            write_glb(path, gltf)
            with patch.dict(sys.modules, {"numpy": Mock()}):
                generator["bake_static_morphs_in_glb"](path, keep=set())
            data = path.read_bytes()
            json_length = struct.unpack_from("<I", data, 12)[0]
            updated = json.loads(data[20:20 + json_length])
            eye, skin = updated["materials"]
            self.assertEqual(eye["extensions"]["KHR_materials_specular"]["specularFactor"], 0.32)
            self.assertEqual(
                eye["extensions"]["KHR_materials_clearcoat"],
                {"clearcoatFactor": 0.7, "clearcoatRoughnessFactor": 0.17},
            )
            self.assertEqual(skin["extensions"], {"KHR_materials_specular": {"specularFactor": 0.1}})
            self.assertIn("KHR_materials_specular", updated["extensionsUsed"])
            self.assertIn("KHR_materials_clearcoat", updated["extensionsUsed"])

    def test_export_human_rejects_preset_without_eyelashes(self):
        human = Mock()
        human.hair.eyelashes.modifiers = []
        fake_game_rig = SimpleNamespace(convert_to_game_rig=Mock())
        with patch.dict(sys.modules, {"HumGen3D.human.process.game_rig": fake_game_rig}):
            with self.assertRaisesRegex(ValueError, "missing its eyelash system"):
                generator["export_human"](human, Path("/tmp/unused.glb"), False, Mock())
        human.hair.eyelashes.convert_to_haircards.assert_not_called()


if __name__ == "__main__":
    unittest.main()
