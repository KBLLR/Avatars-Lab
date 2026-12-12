"""Build contact sheets from hg_range_sweep.py output: one row per key, columns min -> max, labelled.

  python3 scripts/avatars/hg_range_sheets.py var/hg-range-sweep [--per-sheet 10]
Writes <root>/sheets/<gender>-<kind>-NN.png. Needs PIL (system python).
"""
import json
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont

root = Path(sys.argv[1])
per = int(sys.argv[sys.argv.index("--per-sheet") + 1]) if "--per-sheet" in sys.argv else 10
(root / "sheets").mkdir(exist_ok=True)
try:
    font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 13)
    big = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 14)
except OSError:
    font = big = ImageFont.load_default()
LABEL = 170
for gender in ("female", "male"):
    manifest = root / gender / "manifest.json"
    if not manifest.exists():
        continue
    data = json.loads(manifest.read_text())
    groups = {}
    for row in data["rows"]:
        kind = "body" if row["kind"] in ("body", "special") else "face"
        groups.setdefault(kind, []).append(row)
    for kind, rows in groups.items():
        for n in range(0, len(rows), per):
            chunk = rows[n:n + per]
            cell = Image.open(root / gender / chunk[0]["cells"][0]["file"])
            cw, ch = cell.size
            sheet = Image.new("RGB", (LABEL + cw * 7, (ch + 16) * len(chunk)), (235, 235, 238))
            draw = ImageDraw.Draw(sheet)
            for r, row in enumerate(chunk):
                y = r * (ch + 16)
                draw.text((6, y + ch // 2), row["key"], fill=(0, 0, 0), font=big)
                for c, item in enumerate(row["cells"]):
                    x = LABEL + c * cw
                    sheet.paste(Image.open(root / gender / item["file"]).convert("RGB"), (x, y))
                    draw.text((x + 4, y + ch + 1), f"{item['value']:g}", fill=(150, 0, 0) if item["value"] == 0 else (0, 0, 0), font=font)
            path = root / "sheets" / f"{gender}-{kind}-{n // per + 1:02d}.png"
            sheet.save(path)
            print(path)
