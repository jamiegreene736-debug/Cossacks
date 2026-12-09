"""Rebuild the gameplay steam-engine yaw atlas. Requires Mitsuba 3, NumPy and Pillow."""

from collections import defaultdict
from math import cos, sin, pi
from pathlib import Path
import argparse
import tempfile

import drjit as dr
import mitsuba as mi
import numpy as np
from PIL import Image

mi.set_variant("scalar_rgb")
dr.set_thread_count(5)
T = mi.ScalarTransform4f
ROOT = Path(__file__).resolve().parents[1]
MATERIALS = {
    # sRGB paint, metallic, microsurface roughness
    "wine": ("92201c", 0.20, 0.30),
    "boiler": ("92201c", 0.12, 0.32),
    "headboard": ("731d19", 0.1, 0.34),
    "shade": ("631a24", 0.38, 0.30),
    "board": ("32383c", 0.64, 0.30),
    "black": ("171b1b", 0.44, 0.36),
    "roof": ("242728", 0.24, 0.47),
    "iron": ("494b4a", 0.77, 0.27),
    "steel": ("8c9293", 0.81, 0.19),
    "brass": ("d1a25a", 0.74, 0.22),
    "copper": ("b87548", 0.70, 0.23),
    "glass": ("52787e", 0.55, 0.16),
    "lamp": ("ffe7a6", 0.15, 0.19),
    "dark": ("15191a", 0.18, 0.49),
    "seat": ("795536", 0.07, 0.63),
    "fire": ("e97927", 0.05, 0.48),
}
vertices, triangles = defaultdict(list), defaultdict(list)


def quad(mat, a, b, c, d):
    start = len(vertices[mat])
    vertices[mat].extend((a, b, c, d))
    triangles[mat].extend(((start, start + 1, start + 2), (start, start + 2, start + 3)))


def box(mat, x1, x2, y1, y2, z1, z2):
    base = [(x1, y1, z1), (x2, y1, z1), (x2, y2, z1), (x1, y2, z1)]
    top = [(x, y, z2) for x, y, _ in base]
    quad(mat, *reversed(base))
    quad(mat, *top)
    for i in range(4):
        j = (i + 1) % 4
        quad(mat, base[i], base[j], top[j], top[i])


def lathe(mat, axis, center, profile, sides=40, start=0, arc=2 * pi):
    # profile travels along the axis, including any bevels in the casting.
    idx = {"x": 0, "y": 1, "z": 2}[axis]

    def p(along, r, angle):
        v = list(center)
        v[idx] += along
        v[(idx + 1) % 3] += r * cos(angle)
        v[(idx + 2) % 3] += r * sin(angle)
        return tuple(v)

    for (x, r), (u, s) in zip(profile, profile[1:]):
        for i in range(sides):
            a = start + arc * i / sides
            b = start + arc * (i + 1) / sides
            quad(mat, p(x, r, a), p(x, r, b), p(u, s, b), p(u, s, a))


def shaft(mat, axis, center, lo, hi, r, steps=32):
    lathe(mat, axis, center, [(lo, 0), (lo, r), (hi, r), (hi, 0)], steps)


def tube(mat, a, b, r, steps=10):
    a, b = np.array(a), np.array(b)
    n = (b - a) / np.linalg.norm(b - a)
    base = np.array([0, 0, 1] if abs(n[2]) < 0.9 else [0, 1, 0])
    u = np.cross(n, base)
    u *= r / np.linalg.norm(u)
    v = np.cross(n, u)
    ring = [cos(i * 2 * pi / steps) * u + sin(i * 2 * pi / steps) * v for i in range(steps)]
    for i in range(steps):
        j = (i + 1) % steps
        quad(mat, a + ring[i], a + ring[j], b + ring[j], b + ring[i])


def build():
    # Long riveted frames, suspension springs, spoke openings and wheel tyres.
    box("dark", -48, 47, -4.9, 4.9, 7.3, 14.8)
    box("board", 23, 45, -4.7, 4.7, 4.7, 8)
    for side in (-1, 1):
        s = side
        for axle in (-32, -12, 8, 32, 44):
            drive = axle < 20
            r = 9.35 if drive else 4.9
            y = s * 7
            shaft("iron", "y", (axle, 0, r), -7.15, 7.15, 1.4)
            lathe(
                "iron", "y", (axle, y, r), [(-1.1, r - 1.1), (-1.1, r), (1.1, r), (1.1, r - 1.1), (-1.1, r - 1.1)], 48
            )
            lathe(
                "steel",
                "y",
                (axle, y + s * 0.75, r),
                [(-0.2, r - 0.3), (-0.1, r + 0.04), (0.28, r + 0.04), (0.35, r - 0.45)],
                48,
            )
            shaft("shade", "y", (axle, y, r), -1.12, 1.12, 1.85 if drive else 1.15)
            # The bogie spoked wheels have no external connecting rod.
            if not drive:
                for n in range(8):
                    a = n * pi / 4
                    tube("board", (axle, y, r), (axle + cos(a) * (r - 0.7), y, r + sin(a) * (r - 0.7)), 0.42, 6)
            if drive:
                for j in range(3):
                    box(
                        "iron",
                        axle - 3 + j * 0.5,
                        axle + 3 - j * 0.5,
                        min(s * 4.8, s * 6.1),
                        max(s * 4.8, s * 6.1),
                        11 + j * 0.5,
                        11.45 + j * 0.5,
                    )
        # Raised splashers follow the contour of the driving wheel casting.
        for x in (-32, -12, 8):
            lathe(
                "wine",
                "y",
                (x, s * 7.5, 9.35),
                [(-1.4, 9.5), (-1.4, 9.95), (1.4, 9.95), (1.4, 9.5)],
                28,
                0.35,
                pi - 0.7,
            )
            lathe(
                "brass",
                "y",
                (x, s * 8.94, 9.35),
                [(-0.07, 9.6), (-0.07, 9.9), (0.07, 9.9), (0.07, 9.6)],
                28,
                0.35,
                pi - 0.7,
            )
        # Running boards, gold valance line and serrated steps up to the footplate.
        lo, hi = sorted((s * 6.8, s * 11.2))
        box("board", -48, 47, lo, hi, 14.1, 15.2)
        box("wine", -47, 46, s * 11.17 - 0.12, s * 11.17 + 0.12, 13.85, 14.9)
        box("brass", -47, 46, s * 11.34 - 0.04, s * 11.34 + 0.04, 14.55, 14.75)
        for z in (4.3, 8.0, 11.6):
            box("board", -46, -40, *sorted((s * 9.2, s * 12.2)), z, z + 0.65)
            box("steel", -46, -40, s * 12.15 - 0.08, s * 12.15 + 0.08, z + 0.4, z + 0.65)
        for x in (-45, -41):
            tube("iron", (x, s * 10.3, 4), (x, s * 10.3, 14.4), 0.38)
        # Twin externally mounted cylinder blocks and their cast flanges.
        shaft("board", "x", (26, s * 9.4, 7), -3.6, 3.6, 2.9)
        for t in (-3.65, 3.55):
            shaft("iron", "x", (26, s * 9.4, 7), t, t + 0.4, 3.0)
        shaft("steel", "x", (27, s * 9.4, 7), -8, -3.7, 0.68)
        # Horizontal handrail stanchions along the boiler.
        for x in (-20, -6, 9, 24, 34):
            tube("brass", (x, s * 7.1, 25.8), (x, s * 9.45, 25.8), 0.23)
        tube("steel", (-22, s * 9.45, 25.8), (36, s * 9.45, 25.8), 0.26)
        tube("copper", (-23, s * 7.9, 18.9), (27, s * 7.9, 18.9), 0.36)
        for x in (-11, 0, 12):
            shaft("brass", "x", (x, s * 7.9, 18.9), -0.28, 0.28, 0.48)
    # Tapered enamel boiler with lining, smokebox, dished front door and dart.
    lathe(
        "boiler",
        "x",
        (0, 0, 22.6),
        [(-29, 0), (-29, 9.25), (-20, 9.25), (-11, 8.8), (9, 8.35), (24, 7.85), (26, 7.85), (26, 0)],
        64,
    )
    for x, r in [(-21, 9.3), (-10, 8.85), (4, 8.52), (18, 8.10), (25.2, 7.96)]:
        lathe("shade", "x", (x, 0, 22.6), [(-0.57, r), (-0.48, r + 0.13), (0.5, r + 0.13), (0.59, r)], 52)
        for off in (-0.32, 0.32):
            shaft("brass", "x", (x, 0, 22.6), off - 0.065, off + 0.065, r + 0.16, 52)
    lathe(
        "black", "x", (0, 0, 22.6), [(25.9, 0), (25.9, 8.4), (26.45, 8.65), (41.9, 8.65), (42.6, 8.38), (42.6, 0)], 64
    )
    for x in (27, 40.9):
        shaft("iron", "x", (x, 0, 22.6), -0.25, 0.25, 8.74, 64)
    lathe("iron", "x", (0, 0, 22.6), [(42.4, 0), (42.4, 8.45), (43.1, 8.45), (43.45, 7.65), (43.45, 0)], 64)
    lathe(
        "black", "x", (0, 0, 22.6), [(43.35, 0), (43.35, 7.7), (44.1, 7.1), (44.75, 5.1), (45.0, 2.6), (45.02, 0)], 56
    )
    for i in range(20):
        a = 2 * pi * i / 20
        shaft("steel", "x", (43.25, 7.97 * cos(a), 22.6 + 7.97 * sin(a)), 0, 0.23, 0.17, 8)
    tube("steel", (45.1, -2.1, 20.9), (45.7, 2, 24), 0.30)
    tube("steel", (45.2, -1.7, 24.4), (45.6, 1.7, 20.8), 0.29)
    for h in (20.7, 24.9):
        tube("iron", (44.6, 4.1, h), (43.85, 7.0, h), 0.43)
    # Smokebox rivet courses and boiler inspection covers catch the side light.
    for x in (27.7, 39.7):
        for i in range(28):
            a = i * pi / 14
            start = (x, 8.6 * cos(a), 22.6 + 8.6 * sin(a))
            end = (x, 8.83 * cos(a), 22.6 + 8.83 * sin(a))
            tube("iron", start, end, 0.22, 8)
    for s in (-1, 1):
        for x in (-6.3, 11.5, 20.2):
            y, z = s * 5.15, 29.2 if x < 0 else 28.9
            tube("shade", (x, y, z), (x, y + s * 0.14, z + 0.23), 0.76, 16)
            tube("brass", (x, y + s * 0.14, z + 0.23), (x, y + s * 0.18, z + 0.32), 0.27, 10)
        # Flared brass-bordered brass-lettered name panel above the centre driver.
        y = s * 8.76
        box("brass", -11.2, 3.0, *sorted((y, y + s * 0.26)), 21.2, 23.45)
        box("shade", -10.9, 2.7, *sorted((y + s * 0.27, y + s * 0.36)), 21.44, 23.21)
        glyphs = {
            "A": ("010", "101", "111", "101", "101"),
            "C": ("111", "100", "100", "100", "111"),
            "S": ("111", "100", "111", "001", "111"),
            "T": ("111", "010", "010", "010", "010"),
            "L": ("100", "100", "100", "100", "111"),
            "E": ("111", "100", "110", "100", "111"),
        }
        for j, char in enumerate("CASTLE"):
            for row, bits in enumerate(glyphs[char]):
                for col, bit in enumerate(bits):
                    if bit == "1":
                        x = -9.25 + j * 1.85 + col * 0.4 if s < 0 else 1.0 - j * 1.85 - col * 0.4
                        z = 22.78 - row * 0.285
                        box("brass", x, x + 0.30, *sorted((y + s * 0.37, y + s * 0.41)), z, z + 0.24)
    # Raised destination headboard bridges the smokebox door below the chimney.
    # Its curved crown and brass rim read even when the lettering is sub-pixel.
    for i in range(20):
        y0, y1 = -7.8 + i * .78, -7.8 + (i + 1) * .78
        arch = lambda y: 32.7 - .031 * y * y
        for material, x, bottom, top in (("brass", 44.9, -1.90, 1.90),
                                         ("headboard", 45.0, -1.63, 1.63)):
            quad(material, (x,y0,arch(y0)+bottom), (x,y1,arch(y1)+bottom),
                 (x,y1,arch(y1)+top), (x,y0,arch(y0)+top))
    for y in (-4, 4):
        tube("iron", (42.6,y,27.1), (44.8,y,31), .38)
    # Bell-mouthed copper-capped chimney, dome, whistle and paired safety valves.
    lathe(
        "black",
        "z",
        (34, 0, 0),
        [(29.5, 3.1), (30.7, 4.3), (31.3, 4.45), (31.7, 3.36), (32.8, 2.72), (38.1, 2.56), (39.25, 3.3), (40, 3.6)],
        52,
    )
    lathe(
        "copper",
        "z",
        (34, 0, 0),
        [(38.7, 2.92), (39.5, 3.65), (41.0, 3.85), (41.6, 4.04), (42, 3.9), (42, 2.95), (41.3, 2.8)],
        56,
    )
    lathe("dark", "z", (34, 0, 0), [(39.2, 0), (39.2, 2.83), (41.72, 2.83)], 48)
    lathe(
        "wine",
        "z",
        (1.0, 0, 0),
        [
            (30.2, 4.7),
            (31, 4.72),
            (31.5, 4.15),
            (32.3, 3.72),
            (34.6, 3.68),
            (35.7, 3.2),
            (36.45, 2.25),
            (36.85, 0.8),
            (36.88, 0),
        ],
        56,
    )
    lathe(
        "brass", "z", (-17.1, 0, 0), [(30.8, 3.8), (32.1, 3.55), (32.5, 2.85), (34.7, 2.35), (35, 2.1), (35, 0)], 40
    )
    for x in (-18, -16.15):
        shaft("copper", "z", (x, 0, 0), 34.8, 36.9, 0.6)
    shaft("brass", "z", (-24, 4, 0), 30, 36, 0.34)
    shaft("brass", "z", (-24, 4, 0), 34, 36.15, 0.64)
    # Cab with arched roof, open footplate, deep reveals in the maroon side sheets.
    box("shade", -45, -24, -9.35, 9.35, 14.8, 22.7)
    box("dark", -44, -25, -8.8, 8.8, 22.5, 23.1)
    box("wine", -26.2, -24, -9.35, 9.35, 22.7, 29)
    box("wine", -25.8, -24.55, -2.4, 2.4, 28.7, 34.8)
    for s in (-1, 1):
        yl, yh = sorted((s * 8.95, s * 9.45))
        box("wine", -44.7, -24.3, yl, yh, 17.0, 25.4)
        box("wine", -44.7, -24.3, yl, yh, 32.5, 34.7)
        for x in (-44.0, -35.7, -25.5):
            box("wine", x - 0.65, x + 0.65, yl, yh, 25.1, 32.8)
        # Forward glazed cab light, rear open window and substantial brass frames.
        box("glass", -35.0, -26.1, *sorted((s * 8.99, s * 9.1)), 25.45, 32.5)
        box("glass", -25.75, -25.5, *sorted((s * 2.5, s * 8.55)), 29.2, 33.8)
        for a, b in [(-43.3, -36.3), (-35.0, -26.1)]:
            for z in (25.52, 32.39):
                tube("brass", (a, s * 9.51, z), (b, s * 9.51, z), 0.16)
            for x in (a, b):
                tube("brass", (x, s * 9.51, 25.52), (x, s * 9.51, 32.39), 0.17)
        for z in (18.05, 24.3):
            tube("brass", (-44.1, s * 9.53, z), (-24.9, s * 9.53, z), 0.12)
        # Cast cab number plates with raised brass numerals.
        box("brass", -39.6, -30, *sorted((s * 9.5, s * 9.67)), 19.15, 22.7)
        box("shade", -39.3, -30.3, *sorted((s * 9.68, s * 9.73)), 19.42, 22.44)
        digits = {
            "5": ("111", "100", "111", "001", "111"),
            "9": ("111", "101", "111", "001", "111"),
            "7": ("111", "001", "001", "010", "010"),
            "2": ("111", "001", "111", "100", "111"),
        }
        for i, digit in enumerate("5972"):
            for row, bits in enumerate(digits[digit]):
                for col, bit in enumerate(bits):
                    if bit == "1":
                        x = (-38.55 + i * 1.95 + col * 0.4) if s == -1 else (-31.0 - i * 1.95 - col * 0.4)
                        z = 21.78 - row * 0.42
                        box("brass", x, x + 0.36, *sorted((s * 9.74, s * 9.78)), z, z + 0.37)
        # Sand boxes, grab irons, cab fittings.
        box("board", -44.2, -40.2, *sorted((s * 6.5, s * 8.6)), 22.7, 24)
        tube("brass", (-45.25, s * 9.56, 18.1), (-45.25, s * 9.56, 27.6), 0.24)
        for x in (20, 21.3):
            tube("brass", (x, s * 6.5, 18), (x - 1.7, s * 6.7, 10), 0.23)
        for x in (-43, -40, -37, -34, -31, -28, -25.5):
            for z in (17.6, 24.7):
                shaft("copper", "y", (x, s * 9.5, z), -0.13, 0.13, 0.16, 8)
    # Interior blackhead and a copper fire-door, seen through the rear opening.
    shaft("black", "x", (-27.2, 0, 25), -0.65, 0.4, 6.2)
    box("copper", -28.02, -27.92, -2.1, 2.1, 23, 26.3)
    box("fire", -28.05, -28.02, -1.55, 1.55, 24.5, 25.1)
    for y in (-3, 3):
        shaft("brass", "x", (-28.25, y, 28.8), -0.16, 0.15, 0.93, 22)
        shaft("lamp", "x", (-28.45, y, 28.8), -0.05, 0.05, 0.66, 20)
    # Curved roof with rolled edges, standing seams and a ventilator hood.
    for j in range(20):
        y1 = -11.5 + j * 1.15
        y2 = y1 + 1.15
        h = lambda y: 36.5 - 0.019 * y * y
        quad("roof", (-46.5, y1, h(y1)), (-22.7, y1, h(y1)), (-22.7, y2, h(y2)), (-46.5, y2, h(y2)))
        for x in (-46.5, -22.7):
            quad("black", (x, y1, h(y1) - 0.8), (x, y2, h(y2) - 0.8), (x, y2, h(y2)), (x, y1, h(y1)))
    for y in (-11.45, 11.45):
        tube("steel", (-46.6, y, 34.0), (-22.6, y, 34.0), 0.24)
    for x in (-44.7, -29.7, -24.5):
        for j in range(16):
            y = -11.3 + j * 1.4125
            end = y + 1.4125
            tube("iron", (x, y, 36.55 - 0.019 * y * y), (x, end, 36.55 - 0.019 * end * end), 0.14, 6)
    for y in (-8, 8):
        for x in (-45.2, -40.8, -36.4, -32, -27.6, -23.5):
            shaft("iron", "z", (x, y, 36.5 - 0.019 * y * y), -0.05, 0.17, 0.20, 10)
    box("black", -39.6, -33.5, -3.3, 3.3, 36.2, 36.9)
    box("roof", -39.9, -33.2, -3.6, 3.6, 36.85, 37.35)
    # Buffer beams, side buffers, central drawhooks and the front headlamp.
    for sign, beam in ((1, 47), (-1, -46)):
        box("wine", beam - 1, beam + 1, -11.4, 11.4, 9.5, 14.5)
        for y in (-7.4, 7.4):
            a, b = sorted((beam, beam + sign * 4.1))
            shaft("black", "x", (0, y, 11.6), a, b, 1.62)
            a, b = sorted((beam + sign * 4.1, beam + sign * 4.85))
            shaft("steel", "x", (0, y, 11.6), a, b, 2.39)
        tube("iron", (beam, 0, 11.5), (beam + sign * 4.9, 0, 10), 0.55)
    tube("iron", (44.4, 0, 15), (46.7, 0, 24.1), 0.55)
    box("black", 45.3, 47.3, -1.8, 1.8, 23.35, 27.25)
    shaft("brass", "x", (47.25, 0, 25.5), 0, 0.47, 1.76)
    shaft("lamp", "x", (47.7, 0, 25.5), 0, 0.15, 1.38)
    lathe("black", "z", (46.1, 0, 0), [(26.95, 2.05), (27.4, 1.95), (28.15, 0.8), (28.2, 0)], 20)


def write_mesh(path, verts, faces, material):
    # Planar UVs on each sheet of metal keep weathering fixed to the engine.
    arr = np.asarray(verts, dtype=np.float32)
    quads = arr.reshape((-1, 4, 3))
    normals = np.cross(quads[:, 1] - quads[:, 0], quads[:, 3] - quads[:, 0])
    face_axis = np.argmax(np.abs(normals), axis=1)
    uv = np.zeros((len(quads), 4, 2), dtype=np.float32)
    for axis, axes in enumerate(((1, 2), (0, 2), (0, 1))):
        selected = face_axis == axis
        uv[selected] = quads[selected][:, :, list(axes)] / 28
    if material == "boiler":
        # Both sides meet at the crown. The handrail sits below the highlight.
        uv[:, :, 0] = (quads[:, :, 0] + 29) / 55
        uv[:, :, 1] = np.arctan2(abs(quads[:, :, 1]), quads[:, :, 2] - 22.6) / pi
    elif material == "roof":
        uv[:, :, 0] = (quads[:, :, 0] + 46.5) / 23.8
        uv[:, :, 1] = (quads[:, :, 1] + 11.5) / 23
    elif material == "headboard":
        y = quads[:, :, 1]
        uv[:, :, 0] = (y + 7.8) / 15.6
        uv[:, :, 1] = .5 - (quads[:, :, 2] - (32.7 - .031 * y * y)) / 3.26
    vertex_data = np.column_stack((arr, uv.reshape((-1, 2))))
    with open(path, "wb") as f:
        header = f"ply\nformat binary_little_endian 1.0\nelement vertex {len(arr)}\nproperty float x\nproperty float y\nproperty float z\nproperty float s\nproperty float t\nelement face {len(faces)}\nproperty list uchar int vertex_indices\nend_header\n"
        f.write(header.encode())
        f.write(vertex_data.astype("<f4").tobytes())
        face = np.empty(len(faces), dtype=[("count", "u1"), ("indices", "<i4", (3,))])
        face["count"] = 3
        face["indices"] = faces
        f.write(face.tobytes())


def painted_metal(mat, linear):
    # Oxidation, plate variation and oil streaks are deliberately subordinate
    # to the large forms. The texture is repeatable and never swims on curves.
    rng = np.random.default_rng(351 + list(MATERIALS).index(mat))
    size = 384

    def layer(w, h):
        coarse = (rng.random((h, w)) * 255).astype(np.uint8)
        tile = Image.fromarray(np.tile(coarse, (3, 3))).resize((3 * size, 3 * size), Image.Resampling.BICUBIC)
        tile = tile.crop((size, size, 2 * size, 2 * size))
        return np.asarray(tile).astype(np.float32) / 255 - 0.5

    grain = rng.normal(0, 0.016, (size, size))
    strength = 0.22 if mat in ("roof", "black", "board") else 0.12
    pigment = 1 + strength * layer(7, 7) + 0.12 * layer(19, 17) + 0.059 * layer(62, 8) + grain
    pits = np.maximum(layer(42, 44) - 0.2, 0)
    rgb = linear[None, None, :] * pigment[..., None] * (1 - pits[..., None] * 0.25)
    return {"type": "bitmap", "bitmap": mi.Bitmap(rgb.astype(np.float32)), "raw": True}


def sky():
    # Broad sky reflections define cylindrical iron, enamel and copper.
    h, w = 96, 192
    lat, lon = np.mgrid[0:h, 0:w]
    elev = pi * (0.5 - (lat + 0.5) / h)
    az = (lon + 0.5) * 2 * pi / w
    up = np.maximum(np.sin(elev), 0)[..., None]
    rgb = np.where(
        (elev > 0)[..., None], np.array([0.91, 1, 1.12]) * (0.37 + 0.42 * up), np.array([0.10, 0.095, 0.08])
    )
    for direction, height, spread, gain in [(2.2, 0.58, 0.19, 2.0), (4.9, 0.32, 0.45, 0.65)]:
        angular = np.arccos(
            np.clip(np.sin(elev) * sin(height) + np.cos(elev) * cos(height) * np.cos(az - direction), -1, 1)
        )
        rgb += np.exp(-0.5 * (angular / spread) ** 2)[..., None] * np.array([1.1, 1, 0.87]) * gain
    return mi.Bitmap(rgb.astype(np.float32))


def render(destination, preview, frame_count, samples):
    build()
    with tempfile.TemporaryDirectory() as scratch:
        params = {}
        for mat, (value, metal, rough) in MATERIALS.items():
            if not vertices[mat]:
                continue
            path = Path(scratch) / f"{mat}.ply"
            write_mesh(path, vertices[mat], triangles[mat], mat)
            rgb = np.array([int(value[i : i + 2], 16) / 255 for i in (0, 2, 4)])
            linear = np.where(rgb > 0.04045, ((rgb + 0.055) / 1.055) ** 2.4, rgb / 12.92)
            paint = (
                painted_metal(mat, linear)
                if mat in ("wine", "shade", "roof", "black", "board", "iron")
                else {"type": "rgb", "value": linear.tolist()}
            )
            if mat in ("boiler", "headboard", "roof"):
                paint = {"type": "bitmap", "filename": str(ROOT / "scripts/railway-materials" / (mat + ".jpg")),
                         "wrap_mode": "clamp"}
            params[mat] = {
                "type": "ply",
                "filename": str(path),
                "face_normals": True,
                "flip_tex_coords": False,
                "bsdf": {"type": "principled", "base_color": paint, "metallic": metal, "roughness": rough},
            }
        camera = T.look_at(origin=[0, -150, 166], target=[0, 0, 16], up=[0, 0, 1]) @ T.scale([66, 66, 66])
        scene = mi.load_dict(
            {
                "type": "scene",
                "integrator": {"type": "path", "max_depth": 3, "hide_emitters": True},
                **params,
                "sky": {"type": "envmap", "bitmap": sky()},
                "sun": {
                    "type": "directional",
                    "direction": [0.45, 0.28, -0.85],
                    "irradiance": {"type": "rgb", "value": [2.05, 1.86, 1.63]},
                },
                "camera": {
                    "type": "orthographic",
                    "to_world": camera,
                    "near_clip": 0.001,
                    "far_clip": 1000,
                    "film": {
                        "type": "hdrfilm",
                        "width": 330,
                        "height": 330,
                        "pixel_format": "rgba",
                        "rfilter": {"type": "tent"},
                    },
                    "sampler": {"type": "independent", "sample_count": samples},
                },
            }
        )
        settings = mi.traverse(scene)
        sunlight = settings["sun.to_world"]
        atlas = Image.new("RGBA", (8 * 304, ((frame_count + 7) // 8) * 366))
        for idx in range(frame_count):
            turn = T.rotate([0, 0, 1], idx * 360 / frame_count)
            settings["camera.to_world"] = turn @ camera
            settings["sky.to_world"] = turn @ T.rotate([1, 0, 0], 90)
            settings["sun.to_world"] = turn @ sunlight
            settings.update()
            raw = np.asarray(mi.render(scene, spp=samples, seed=17)).copy()
            alpha = raw[..., 3:4]
            rgb = np.divide(raw[..., :3], np.maximum(alpha, 1.0e-5))
            rgb = np.where(rgb < 0.0031308, 12.92 * rgb, 1.055 * np.maximum(rgb, 0) ** (1 / 2.4) - 0.055)
            rgba = np.concatenate((np.clip(rgb, 0, 1), alpha), axis=2)
            frame = Image.fromarray(np.rint(np.clip(rgba, 0, 1) * 255).astype("uint8")).resize(
                (330, 467), Image.Resampling.LANCZOS
            )
            # World origin was at (165, 233.5 + 16 * 2.5); trim fixed empty borders.
            left, top, right, bottom = frame.getchannel("A").getbbox()
            if not (13 < left and 44 < top and right < 317 and bottom < 410):
                raise ValueError(f"Locomotive exceeds frame {idx}: {(left, top, right, bottom)}")
            frame = frame.crop((13, 44, 317, 410))
            atlas.paste(frame, ((idx % 8) * 304, (idx // 8) * 366))
            if preview and idx in (0, 2, 4, frame_count // 4, frame_count // 2):
                frame.save(preview / f"engine-{idx}.png")
            print(f"Baked {idx + 1}/{frame_count}", flush=True)
        destination.parent.mkdir(exist_ok=True, parents=True)
        atlas.save(destination, "WEBP", quality=95, method=5, alpha_quality=100)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "assets/railway/hogwarts-locomotive.webp")
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--frames", type=int, default=32)
    parser.add_argument("--samples", type=int, default=192)
    args = parser.parse_args()
    render(args.output, args.preview, args.frames, args.samples)
