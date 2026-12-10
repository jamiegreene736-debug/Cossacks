"""Bake the dragoon and sipahi from a single registered painting per rider."""
from math import cos, pi, sin
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Image.open(ROOT / 'scripts/art/cavalry-riders.webp').convert('RGBA')
CELL = (336, 320)
STRIDES = 12
# Working coordinates allow the forelegs and tail to reach past the standing pose.
WIDTH, HEIGHT = 560, 600
PAD = 56
Y, X = np.indices((HEIGHT, WIDTH))
X = X - PAD


def layers(row):
    offset = (0, 444)[row]
    rgba = np.asarray(SOURCE)
    # Between the English muzzle and the grey horse's tail the gutter changes x.
    boundary = np.where(np.arange(HEIGHT) < 290, 453, 438)
    crop = Image.new('RGBA', (WIDTH, HEIGHT))
    src = rgba.copy()
    columns = np.arange(SOURCE.width)[None, :]
    src[:, :, 3] *= (columns < boundary[:, None]) if row == 0 else (columns >= boundary[:, None])
    crop.paste(Image.fromarray(src), (PAD - offset, 0))
    pixels = np.array(crop)

    def cut(mask):
        part = pixels.copy()
        part[~mask, 3] = 0
        pixels[mask, 3] = 0
        return Image.fromarray(part)

    # Trace the gaps between the four legs at the hip, hock and fetlock.
    rear_edge = np.interp(Y, [365, 400, 445, 490, 556],
                          [100, 90, 78, 75, 87] if row == 0 else [99, 88, 76, 72, 86])
    tail_edge = np.interp(Y, [365, 400, 440, 485, 505],
                          [62, 60, 47, 37, 34] if row == 0 else [56, 54, 44, 34, 32])
    fore_edge = np.interp(Y, [380, 407, 438, 490, 556],
                          [284, 283, 280, 276, 287] if row == 0 else [289, 285, 285, 278, 292])
    rear = (Y >= 368) & (X > tail_edge) & (X < 155)
    front = (Y >= (400 if row else 396)) & (X > 238)
    parts = [cut(rear & (X < rear_edge)), cut(rear & (X >= rear_edge)),
             cut(front & (X < fore_edge)), cut(front & (X >= fore_edge))]
    blade_x, blade_y = (235, 174) if row == 0 else (680 - offset, 180)
    blade = cut((X >= blade_x - 4) & (Y < blade_y) & (X < 320))
    return Image.fromarray(pixels), parts, blade, (blade_x + PAD, blade_y)


def warp_leg(leg, root, phase, attack, fore):
    # First half is the planted stroke. During recovery the knee folds forward
    # and the hoof describes an arc under the belly before the next contact.
    wave = cos(2 * pi * phase)
    recovery = max(0, -sin(2 * pi * phase))
    hip_x = 65 * wave
    hoof_lift = 47 * recovery
    if attack and fore:
        hoof_lift += 29
    source_y = np.arange(root, HEIGHT + 65)
    t = np.clip((source_y - root) / (551 - root), 0, 1)
    # Flex the carpus forward and the hind hock backward. The distal
    # half folds back under the joint while the opposite diagonal plants.
    knee = np.maximum(0, 1 - np.abs(t - 0.43) / np.where(t < 0.43, 0.43, 0.57))
    dx = hip_x * t**1.3 + (56 if fore else -40) * recovery * knee
    dest_y = source_y - hoof_lift * t**1.45
    # Map horizontal scan bands back to their source. The root stays attached
    # and the texture follows the bend all the way down to the hoof.
    mesh = []
    for top in range(root, HEIGHT, 3):
        bottom = min(HEIGHT, top + 3)
        a, b = np.interp([top, bottom], dest_y, source_y)
        da, db = np.interp([a, b], source_y, dx)
        mesh.append(((0, top, WIDTH, bottom), (-da, a, -db, b, WIDTH-db, b, WIDTH-da, a)))
    return leg.transform((WIDTH, HEIGHT), Image.Transform.MESH, mesh, Image.Resampling.BICUBIC)


def paint(rig, phase=None, attack=False):
    body, legs, blade, grip = rig
    out = Image.new('RGBA', (WIDTH, HEIGHT))
    # Opposite diagonals support the rider in turn. The hind beat leads slightly.
    for leg in [1, 2, 0, 3]:
        part = legs[leg]
        if phase is not None:
            root = 395 if leg >= 2 else 368
            part = warp_leg(part, root, (phase + [0.54, 0.04, 0.5, 0][leg]) % 1, attack, leg >= 2)
        out.alpha_composite(part)
    out.alpha_composite(body)
    if attack:
        blade = blade.rotate(-58, Image.Resampling.BICUBIC, center=grip)
    out.alpha_composite(blade)
    return out.crop((0, 23, WIDTH, 556)).resize(CELL, Image.Resampling.LANCZOS)


def bake(name, phases):
    sheet = Image.new('RGBA', (CELL[0]*len(phases), CELL[1]*2))
    for row in range(2):
        rig = layers(row)
        for col, (phase, attack) in enumerate(phases):
            sheet.alpha_composite(paint(rig, phase, attack), (col*CELL[0], row*CELL[1]))
    sheet.save(ROOT / 'assets/units' / name, lossless=True, method=6)


if __name__ == '__main__':
    bake('cavalry.webp', [(None, False), (0.2, False), (0.7, False), (0.13, True)])
    bake('cavalry-walk.webp', [(i/STRIDES, False) for i in range(STRIDES)])
