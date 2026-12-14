"""Exercise HG's eyebrow selection and readback boundary without launching Blender."""
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

with patch.dict(sys.modules, {"bpy": Mock(), "mathutils": Mock()}):
    builder = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/avatars/hg_build_from_spec.py"))


class BrowTests(unittest.TestCase):
    def setUp(self):
        self.human = Mock()
        self.human.height.centimeters = 177
        self.human.hair.eyebrows.modifiers = [SimpleNamespace(particle_system=SimpleNamespace(name="Eyebrows_002"))]
        self.human.hair.set_from_dict.return_value = []
        self.spec = {"hair": {"eyebrows": {"style": "Eyebrows_002", "lightness": .35}}}

    def test_select_and_read_back(self):
        builder["Applier"](self.human, self.spec, []).hair()
        expected = {"eyebrows": {"set": "Eyebrows_002", "lightness": .35}}
        self.human.hair.set_from_dict.assert_called_once_with(expected)
        self.human.hair.as_dict.return_value = expected
        _, checks = builder["readback"](self.human, self.spec)
        self.assertEqual({row["field"]: row["ok"] for row in checks},
                         {"hair.eyebrows.style": True, "hair.eyebrows.lightness": True})
        expected["eyebrows"]["set"] = "Eyebrows_001"
        _, checks = builder["readback"](self.human, self.spec)
        self.assertFalse(next(row["ok"] for row in checks if row["field"] == "hair.eyebrows.style"))

    def test_missing_set_rejected_before_hg_hides_existing_brows(self):
        self.human.hair.eyebrows.modifiers = []
        with self.assertRaisesRegex(ValueError, "Eyebrow set unavailable"):
            builder["Applier"](self.human, self.spec, []).hair()
        self.human.hair.set_from_dict.assert_not_called()


if __name__ == "__main__":
    unittest.main()
