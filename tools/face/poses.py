#!/usr/bin/env python3
"""For tools/face-test.py: bends a portrait so that the middle of the face moves against its edge, about what a turned head looks like.
poses.py PICTURE FOLDER X Y RADIUS NOSE_X NOSE_Y   (the middle of the face; the nose, which moves more than the eyes when a head turns)"""
import sys

import numpy as np
from PIL import Image

src, out, cx, cy, r, nx, ny = sys.argv[1], sys.argv[2], *map(float, sys.argv[3:8])
a = np.asarray(Image.open(src).convert("RGB")).astype(float)
h, w, _ = a.shape
y, x = np.mgrid[0:h, 0:w].astype(float)
face = np.clip(1 - ((x - cx) ** 2 + (y - cy) ** 2) / r ** 2, 0, 1)
nose = np.clip(1 - ((x - nx) ** 2 + (y - ny) ** 2) / (r * 0.6) ** 2, 0, 1)
for name, dx, dy in (("straight", 0, 0), ("left", -1, 0), ("up", 0, -1), ("down", 0, 1)):
    f, strong = (nose, range(16, 70, 4)) if dx else (face, (40, 60, 85))
    for n, k in enumerate(strong):
        sx, sy = np.clip(x - dx * k * f, 0, w - 1.01), np.clip(y - dy * k * f, 0, h - 1.01)
        i, j = sy.astype(int), sx.astype(int)
        u, v = (sy - i)[..., None], (sx - j)[..., None]
        b = a[i, j] * (1 - u) * (1 - v) + a[i + 1, j] * u * (1 - v) + a[i, j + 1] * (1 - u) * v + a[i + 1, j + 1] * u * v
        picture = Image.fromarray(b.astype("uint8"))
        picture.save(f"{out}/{name}-{n}.jpg", quality=95)
        if name == "left":  # in the mirror it is the other turn
            picture.transpose(Image.Transpose.FLIP_LEFT_RIGHT).save(f"{out}/right-{n}.jpg", quality=95)
