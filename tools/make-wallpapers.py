#!/usr/bin/env python3
"""Draws the wallpapers of the themes (app/assets/wallpapers): soft light on a gradient. Needs numpy and Pillow."""
import os

import numpy as np
from PIL import Image

W, H = 2560, 1440
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app", "assets", "wallpapers")
# name: (top, bottom, waves as (height, colour, strength), glows as (x, y, size, colour, strength))
SCENES = {
    "aurora": ("#070b1f", "#1a1440", [(.38, "#28e0b0", .55), (.50, "#4a7bff", .5), (.62, "#b04dff", .5)],
               [(.75, .15, .5, "#3c2a90", .5)]),
    "ocean": ("#04263f", "#0a5f86", [(.55, "#1fb6d6", .42), (.68, "#0d7fb3", .5), (.82, "#063a5c", .75)],
              [(.25, .12, .55, "#7fe3ff", .35)]),
    "sunset": ("#2b1750", "#ff8a4c", [(.66, "#ff5d73", .5), (.78, "#a8326e", .6), (.90, "#3d1748", .85)],
               [(.62, .52, .32, "#ffe0a3", .85)]),
    "rain": ("#0a0f1a", "#1c2a3a", [(.60, "#24455e", .5), (.80, "#0d1722", .8)],
             [(.2, .7, .3, "#ffb35c", .28), (.52, .78, .22, "#4fb7ff", .3), (.82, .66, .28, "#ff6f91", .25)]),
    "rose": ("#3a1030", "#e78fb3", [(.50, "#ff7fb0", .4), (.66, "#c2417f", .5), (.84, "#5e1a48", .7)],
             [(.3, .2, .5, "#ffd1e3", .4)]),
    "forest": ("#0b1f1a", "#2f6b4f", [(.52, "#58b07c", .38), (.68, "#1f5c45", .6), (.84, "#0c2a22", .85)],
               [(.7, .18, .5, "#d9f2a5", .4)]),
    "day": ("#bfe0ff", "#fdf1e4", [(.62, "#a9c8f5", .55), (.76, "#c9b8f2", .5), (.90, "#f6c9d6", .6)],
            [(.72, .22, .4, "#ffffff", .85)]),
}


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)


def draw(name, scene, seed):
    rng = np.random.default_rng(seed)
    top, bottom, waves, glows = scene
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    u, v = x / W, y / H
    img = rgb(top) * (1 - v[..., None]) + rgb(bottom) * v[..., None]
    for gx, gy, size, colour, strength in glows:
        d = np.hypot((u - gx) * W / H, v - gy) / size
        a = (np.exp(-3 * d * d) * strength)[..., None]
        img = img * (1 - a) + rgb(colour) * a
    for i, (height, colour, strength) in enumerate(waves):
        p = rng.uniform(0, 6.28, 3)
        line = height + .055 * np.sin(u * 4.2 + p[0]) + .03 * np.sin(u * 8.5 + p[1]) + .012 * np.sin(u * 17 + p[2])
        d = v - line
        # a soft bright edge that fades down
        a = (np.clip(d / .012, 0, 1) * np.exp(-np.clip(d, 0, None) * (2.2 if name != "aurora" else 5)) * strength)[..., None]
        img = img * (1 - a) + rgb(colour) * a
    if name == "rain":
        drops = np.zeros((H, W), np.float32)
        for _ in range(900):
            cx, cy, n = rng.integers(0, W), rng.integers(0, H - 60), rng.integers(12, 55)
            drops[cy:cy + n, cx:cx + 2] += np.linspace(0, .22, n)[:, None] * rng.uniform(.3, 1)
        img += drops[..., None] * 160
    img += rng.normal(0, 1.1, (H, W, 1))  # no banding
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + ".jpg"), quality=86, optimize=True)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for k, (scene_name, s) in enumerate(SCENES.items()):
        draw(scene_name, s, 7 + k)
