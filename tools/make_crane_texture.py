"""Cuts the crane on the "you're early!" page out of its photograph: static/img/crane.webp.

The photograph (pexels.com photo 15477406) stays in the project root, gitignored. Only the part of the crane that is
ever shown as a photograph is kept, with the sky, the neighbouring crane and the stay ropes taken out; the rest of the
crane is drawn as lines by static/js/fragments.js, which uses the same coordinates as here: the photo at 1400 high.

    python tools/make_crane_texture.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
CROP = (322, 540, 592, 1228)   # also CRANE_ART in fragments.js
SCALE = 1.7                    # pixels a unit in the result

# places as light as the sky that are part of the crane: painted steel, the number, the sign, the white strip
SOLID = [
    [(425, 1129), (462, 1076), (482, 1066), (493, 1064), (493.5, 1171), (425, 1171)],
    [(434, 1171), (485, 1171), (484.5, 1232), (434, 1232)],
    [(497, 1009), (573.5, 1014), (574.5, 1025), (583, 1026), (582.5, 1079), (497, 1068)],
    [(532, 996), (551, 996), (551, 1007), (532, 1007)],
    [(373, 1043), (398, 1041), (415, 1041), (415, 1071), (395, 1072), (378, 1069)],
    [(478, 1062), (492, 1056), (500, 1066), (484, 1070)],
]
# not the crane, or drawn as lines instead
OUT = [
    [(367, 500), (380, 553), (389, 590), (399, 628), (410, 674), (421, 719), (433.5, 764), (444, 806), (456, 808), (466, 803), (476, 790), (470, 777), (600, 777), (600, 500)],
    [(584.5, 1000), (600, 1000), (600, 1240), (571, 1240), (571, 1084), (577, 1080.5), (584.5, 1080.5)],
]


def main():
    photo = Image.open(next(ROOT.glob("pexels-photo-15477406*"))).convert("L")
    k = photo.height / 1400
    part = photo.crop([round(v * k) for v in CROP])
    grey = np.asarray(part, dtype=np.float32) / 255

    def mask(shapes):
        m = Image.new("L", part.size, 0)
        for shape in shapes:
            ImageDraw.Draw(m).polygon([((x - CROP[0]) * k, (y - CROP[1]) * k) for x, y in shape], fill=255)
        return np.asarray(m) > 0

    # the sky, as a smooth surface through the places that are plainly sky
    h, w = grey.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    terms = [np.ones_like(xx), xx / w, yy / h, (xx / w) ** 2, (yy / h) ** 2, xx * yy / w / h]
    plain = grey > 0.72
    step = plain[::7, ::7]
    fit, *_ = np.linalg.lstsq(np.stack([t[::7, ::7][step] for t in terms], 1), grey[::7, ::7][step], rcond=None)
    sky = sum(c * t for c, t in zip(fit, terms))

    t = np.clip((sky - grey - 0.10) / 0.17, 0, 1)
    alpha = t * t * (3 - 2 * t)
    alpha[mask(SOLID)] = 1
    alpha[mask(OUT)] = 0
    ink = np.clip((grey - (1 - alpha) * sky) / np.maximum(alpha, 0.05), 0, 1)
    ink = np.clip((ink - 0.07) / 0.60, 0, 1) ** 0.9   # the photo is flat and grey: give it the drawing's contrast

    size = (round((CROP[2] - CROP[0]) * SCALE), round((CROP[3] - CROP[1]) * SCALE))
    small = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize(size, Image.LANCZOS))
    a = np.clip(small(alpha), 0, 1)
    c = np.clip(small(ink * alpha) / np.maximum(a, 1e-3), 0, 1)
    c[a < 0.02] = 0
    out = np.dstack([c, c, c, a])
    target = ROOT / "static" / "img" / "crane.webp"
    Image.fromarray((out * 255).round().astype(np.uint8)).save(target, quality=84, method=6)
    print(f"{target.relative_to(ROOT)}: {size[0]}x{size[1]}, {target.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
