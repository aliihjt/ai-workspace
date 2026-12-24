#!/usr/bin/env python3
"""For tools/face-test.py: bends a portrait so that the middle of the face moves against its edge, about what a turned head looks like.
poses.py PICTURE FOLDER X Y RADIUS   (the middle of the face)"""
import sys

import numpy as np
from PIL import Image

src, out, cx, cy, r = sys.argv[1], sys.argv[2], *map(float, sys.argv[3:6])
a = np.asarray(Image.open(src).convert("RGB")).astype(float)
h, w, _ = a.shape
y, x = np.mgrid[0:h, 0:w].astype(float)
f = np.clip(1 - ((x - cx) ** 2 + (y - cy) ** 2) / r ** 2, 0, 1)
for name, dx, dy in (("straight", 0, 0), ("left", -1, 0), ("right", 1, 0), ("up", 0, -1), ("down", 0, 1)):
    for n, k in enumerate((40, 60, 85)):
        sx, sy = np.clip(x - dx * k * f, 0, w - 1.01), np.clip(y - dy * k * f, 0, h - 1.01)
        i, j = sy.astype(int), sx.astype(int)
        u, v = (sy - i)[..., None], (sx - j)[..., None]
        b = a[i, j] * (1 - u) * (1 - v) + a[i + 1, j] * u * (1 - v) + a[i, j + 1] * (1 - u) * v + a[i + 1, j + 1] * u * v
        Image.fromarray(b.astype("uint8")).save(f"{out}/{name}-{n}.jpg", quality=95)
