"""Cut the left wings out of the butterfly drawing, for the painted half of the wireframe butterfly.

    python tools/make_wing_texture.py

Reads the drawing in the project root (monochrome-butterfly-*.png, which stays out of the repo) and writes
static/img/wing.webp. static/js/wireframe.js says where each wing's outline sits in that picture (`art`, in its pixels),
so if CROP changes, those points move with it.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CROP = (0, 255, 440, 525)  # left, top, right, bottom in the drawing: its left forewing and hindwing

source = sorted(ROOT.glob("monochrome-butterfly-*.png"))
if not source:
    raise SystemExit("no monochrome-butterfly-*.png in the project root")
wing = Image.open(source[0]).convert("RGBA").crop(CROP)
out = ROOT / "static" / "img" / "wing.webp"
wing.save(out, "WEBP", quality=84, alpha_quality=100, method=6)
print(f"{out.relative_to(ROOT)}: {wing.width}x{wing.height}, {out.stat().st_size // 1024} KB")
