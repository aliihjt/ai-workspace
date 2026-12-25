#!/usr/bin/env python3
"""For tools/face-test.py: turns the head of a portrait a little, as if the picture lay on a round head with a nose.
poses.py PICTURE FOLDER X Y WIDTH HEIGHT NOSE_X NOSE_Y   (the middle of the head, half its width and height, the tip of the nose)"""
import sys

import numpy as np
from PIL import Image

src, out = sys.argv[1:3]
cx, cy, rx, ry, nx, ny = map(float, sys.argv[3:9])
a = np.asarray(Image.open(src).convert("RGB")).astype(float)
h, w, _ = a.shape
Y, X = np.mgrid[0:h, 0:w].astype(float)


def depth(x, y):
    head = np.sqrt(np.clip(1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2, 0, 1)) * rx
    return head + 0.22 * rx * np.exp(-((x - nx) ** 2 + ((y - ny) * 0.8) ** 2) / (2 * (0.16 * rx) ** 2))


def turned(yaw, pitch):  # where does each point of the new picture come from? (found in a few rounds)
    yaw, pitch = np.radians(yaw), np.radians(pitch)
    x, y = X.copy(), Y.copy()
    for _ in range(25):
        z = depth(x, y)
        inside = np.clip(z / (0.35 * rx), 0, 1)
        gx = cx + ((X - cx) - z * np.sin(yaw)) / np.cos(yaw)
        gy = cy + ((Y - cy) - z * np.sin(pitch)) / np.cos(pitch)
        x, y = 0.5 * x + 0.5 * (inside * gx + (1 - inside) * X), 0.5 * y + 0.5 * (inside * gy + (1 - inside) * Y)
    x, y = np.clip(x, 0, w - 1.01), np.clip(y, 0, h - 1.01)
    i, j = y.astype(int), x.astype(int)
    u, v = (y - i)[..., None], (x - j)[..., None]
    b = a[i, j] * (1 - u) * (1 - v) + a[i + 1, j] * u * (1 - v) + a[i, j + 1] * (1 - u) * v + a[i + 1, j + 1] * u * v
    return Image.fromarray(b.astype("uint8"))


for name, yaw, pitch in (("straight", 0, 0), ("left", -1, 0), ("right", 1, 0), ("up", 0, -1), ("down", 0, 1)):
    for n in range(14):
        turned(yaw * (4 + 2 * n), pitch * (4 + 2 * n)).save(f"{out}/{name}-{n}.jpg", quality=95)
