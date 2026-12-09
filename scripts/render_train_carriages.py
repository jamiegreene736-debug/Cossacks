"""Bake British compartment coaches and a coal tender for the railway renderer.

Run with Python, Mitsuba 3, NumPy and Pillow installed. By default both
32-heading atlases are written into the game's assets/railway directory.
"""

import argparse
import itertools
import math
import random
from collections import defaultdict
from math import cos, pi, sin
from pathlib import Path

import drjit as dr
import mitsuba as mi
import numpy as np
from PIL import Image

mi.set_variant("scalar_rgb")
T = mi.ScalarTransform4f
CELL = 320
HEADINGS = 32
ASSETS = Path(__file__).resolve().parents[1] / "assets" / "railway"

meshes = defaultdict(lambda: [[], [], []])
rng = random.Random(34817)


def rgb(h):
    return tuple((int(h[i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4))


def face(pts, h, k="paint"):
    vertices, faces, colors = meshes[k]
    i = len(vertices)
    vertices.extend(pts)
    colors.extend([rgb(h)] * len(pts))
    for q in range(1, len(pts) - 1):
        faces.append((i, i + q, i + q + 1))


def box(x, y, z, dx, dy, dz, h, k="paint"):
    a, b, c = x - dx / 2, y - dy / 2, z - dz / 2
    A, B, E = x + dx / 2, y + dy / 2, z + dz / 2
    pts = [
        (a, b, c),
        (A, b, c),
        (A, B, c),
        (a, B, c),
        (a, b, E),
        (A, b, E),
        (A, B, E),
        (a, B, E),
    ]
    for q in [
        [3, 2, 1, 0],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
    ]:
        face([pts[i] for i in q], h, k)


def pipe(a, b, r, h, k="metal", n=9, r2=None):
    a = np.array(a)
    b = np.array(b)
    v = b - a
    v = v / np.linalg.norm(v)
    uq = np.cross(v, (0, 0, 1) if abs(v[2]) < 0.8 else (0, 1, 0))
    uq /= np.linalg.norm(uq)
    vq = np.cross(v, uq)
    ends = [
        [
            anchor + (rad * (cos(i * 2 * pi / n) * uq + sin(i * 2 * pi / n) * vq))
            for i in range(n)
        ]
        for anchor, rad in ((a, r), (b, r2 if r2 is not None else r))
    ]
    face(ends[0][::-1], h, k)
    face(ends[1], h, k)
    for j in range(n):
        face([ends[0][j], ends[0][(j + 1) % n], ends[1][(j + 1) % n], ends[1][j]], h, k)


def wire(a, b, r=0.17, h="ad9167"):
    pipe(a, b, r, h, n=6)


def wheelset(x):
    wheelZ = 3.45
    pipe((x, -7.7, wheelZ), (x, 7.7, wheelZ), 0.75, "4d5050")
    for side in [-1, 1]:
        y = side * 7.0
        pipe((x, y - 0.56, wheelZ), (x, y + 0.56, wheelZ), 3.45, "757b79", n=24)
        pipe((x, y - 0.67, wheelZ), (x, y + 0.67, wheelZ), 3.08, "303538", n=20)
        # Concentric casting rings and metal journal rather than an ink disc.
        pipe((x, y - 0.72, wheelZ), (x, y + 0.72, wheelZ), 2.3, "404547", n=16)
        pipe((x, y - 0.86, wheelZ), (x, y + 0.86, wheelZ), 1.1, "68706e", n=12)
        for i in range(7):
            a = i * 2 * pi / 7
            wire(
                (x + 0.6 * cos(a), y + side * 0.75, wheelZ + 0.6 * sin(a)),
                (x + 2.65 * cos(a), y + side * 0.75, wheelZ + 2.65 * sin(a)),
                0.16,
                "777a76",
            )


def bufferbeam(length, half, top):
    for sign in (-1, 1):
        end = sign * length
        box(end, 0, 6.7, 0.85, 18.9, 2.2, "743327")
        for y in (-5.25, 5.25):
            pipe((end, y, 6.65), (sign * (half - 1), y, 6.65), 0.88, "4a4c49")
            pipe(
                (sign * (half - 0.96), y, 6.65),
                (sign * half, y, 6.65),
                1.36,
                "696a62",
                n=12,
            )
        for y in (-8.0, 8.0):
            wire(
                (end + sign * 0.55, y, 9.3), (end + sign * 0.55, y, top), 0.23, "b8a16e"
            )
        box(end + sign * 0.8, 0, 5.5, 1.0, 1.5, 1.5, "393a36", "metal")


def chassis(length, span, tender=False):
    length / 2
    for side in [-1, 1]:
        box(0, side * 8.1, 6.9, length, 1.25, 2.15, "393937", "metal")
        box(0, side * 8.68, 7.74, length, 0.35, 0.32, "8d8171", "metal")
    box(0, 0, 8.15, length, 19.2, 1.30, "312f2c", "metal")
    for bogie in [-span, span]:
        wh = 3.5 if tender else 3.8
        for x in [bogie - wh, bogie + wh]:
            wheelset(x)
        for side in [-1, 1]:
            y = side * 8.22
            box(bogie, y, 4.8, wh * 2 + 3, 0.85, 1.62, "4e504d", "metal")
            for x in [bogie - wh, bogie + wh]:
                box(x, y, 4.07, 1.72, 1.2, 1.55, "575a57", "metal")
                for dz, dl in [(0, 1.8), (0.35, 2.5), (0.68, 3.4)]:
                    box(x, y, 5.36 + dz, dl, 0.85, 0.28, "73756c", "metal")
            pipe((bogie, y - 0.6, 5.3), (bogie, y + 0.6, 5.3), 0.7, "7b786c")
    for x in [-9.5, 8]:
        box(x, 0, 5.68, 6.7, 11.5, 3.1, "454745", "metal")
    if not tender:
        for side in [-1, 1]:
            y = side * 6.7
            wire((-22, y, 7.4), (-9, y, 3.66), 0.25, "797366")
            wire((-9, y, 3.66), (9, y, 3.66), 0.25, "797366")
            wire((9, y, 3.66), (22, y, 7.4), 0.25, "797366")


def livery_panel(role, half_length, across, bottom, top):
    # The artwork replaces the exterior skin. Bogies, roof and gangways retain
    # their own geometry and occlude the panel naturally on end-on views.
    for side in (-1, 1):
        left, right = -side * half_length, side * half_length
        y = side * across
        face([(left, y, top), (right, y, top), (right, y, bottom),
              (left, y, bottom)], "ffffff", role)


def coach():
    chassis(67.8, 23.5)
    bufferbeam(33.55, 36.5, 17)
    # Slightly inset lower girders and a continuous beaded waist.
    box(0, 0, 16.2, 65.8, 18.95, 14.4, "78242f")
    for side in (-1, 1):
        y = side * 9.68
        box(0, y, 13.05, 65.9, 0.6, 8.7, "822735")
        box(0, side * 9.55, 20.8, 65.92, 0.5, 7.2, "60242c")
        for z, width, color in [
            (9.1, 0.3, "9d7a42"),
            (9.79, 0.16, "daa95d"),
            (16.0, 0.43, "462029"),
            (16.36, 0.20, "d6ac65"),
            (24.0, 0.47, "9b7752"),
        ]:
            box(0, side * 10.04, z, 65.88, 0.48, width, color)
        for idx, x in enumerate([-28.1, -18.9, -9.45, 0, 9.45, 18.9, 28.1]):
            door = idx in (0, 6)
            w = 5.0 if door else 7.25
            if door:
                box(x, side * 10.0, 16.4, 6.9, 0.42, 14.1, "64232c")
                for dx in (-3, 3):
                    box(x + dx, side * 10.22, 16.3, 0.17, 0.20, 13.35, "bd9458")
                box(x + 2, side * 10.42, 16.2, 0.95, 0.37, 0.22, "e3bd77", "metal")
                box(x, side * 10.32, 8.25, 6.0, 2.4, 0.59, "4c493f", "metal")
            else:
                box(x, side * 10.14, 12.75, 8.42, 0.36, 4.6, "a95849")
                box(x, side * 10.37, 12.75, 8.02, 0.18, 4.22, "66212d")
                box(x, side * 10.49, 12.76, 7.55, 0.12, 3.53, "812936")
            box(x, side * 10.01, 20.0, w + 0.85, 0.52, 6.8, "ba9864", "metal")
            box(x, side * 10.31, 20.0, w + 0.49, 0.19, 6.45, "352a25")
            tint = [
                "5f7676",
                "74877e",
                "556d72",
                "647978",
                "899286",
                "536970",
                "687a78",
            ][idx]
            box(x, side * 10.45, 20, w, 0.15, 5.94, tint, "glass")
            # Softer sky reflection in the ventilator and shaded sill over the passenger areas.
            box(x, side * 10.57, 21.99, w - 0.15, 0.06, 1.44, "9caaa3", "glass")
            box(x, side * 10.60, 21.16, w, 0.12, 0.22, "6d6250")
            box(x, side * 10.55, 17.33, w, 0.13, 0.40, "413a34")
            # Curtains form triangular lining folds in selected compartments.
            if idx in (1, 3, 4):
                for k in [-1, 1]:
                    face(
                        [
                            (x + k * w * 0.48, side * 10.63, 21.08),
                            (x + k * w * 0.17, side * 10.63, 21.08),
                            (x + k * w * 0.44, side * 10.63, 18.15),
                        ],
                        "c5a77a",
                        "cloth",
                    )
            if not door:
                for q in [-1, 1]:
                    box(
                        x + q * (w * 0.5 + 0.24),
                        side * 10.55,
                        19.9,
                        0.2,
                        0.1,
                        5.7,
                        "e1b77b",
                    )
        # Golden company crest within the central lower raised panel.
        for size, z, h in [(1.65, 13.2, "d5ad65"), (0.96, 13.3, "923d37")]:
            pipe((0, side * 10.57, z), (0, side * 10.70, z), size, h, "paint", 12)
        for x in [-27.5, 27.5]:
            for dz in [-0.6, 0.6]:
                box(x, side * 10.52, 13.22 + dz, 1.55, 0.15, 0.20, "deb370")
    livery_panel("coach_livery", 32.93, 10.78, 8.9, 24.0)
    # Coach ends and accordion gangways.
    for side in (-1, 1):
        for h, w, z in [("662631", 18.9, 16.4), ("312e2c", 8, 16.5)]:
            box(side * 33.15, 0, z, 1, w, 14.7, h)
        for i in range(3):
            box(
                side * (33.4 + i * 0.55),
                0,
                16.4,
                0.32,
                8.0 - i * 0.3,
                13.7 - i * 0.2,
                "514d45",
            )
        box(side * 34.74, 0, 16.4, 0.40, 6.9, 12.3, "292a28")
        for y in [-6.4, 6.4]:
            box(side * 33.74, y, 19.2, 0.14, 2.6, 4.1, "60736f", "glass")
    # Elliptical barrel roof formed of continuous longitudinal strips.
    roofprofile = []
    for i in range(21):
        t = i * pi / 20
        roofprofile.append((10.56 * cos(t), 24.0 + 4.95 * sin(t)))
    for (y, z), (Y, Z) in itertools.pairwise(roofprofile):
        face([(-33.7,y,z), (33.7,y,z), (33.7,Y,Z), (-33.7,Y,Z)], "414648", "roof")
    for end in (-33.7, 33.7):
        face([(end, y, z) for y, z in roofprofile], "4a4e4e", "roof")
    for x in [-28, -18.8, -9.4, 0, 9.4, 18.8, 28]:
        for (y, z), (Y, Z) in itertools.pairwise(roofprofile):
            face(
                [
                    (x - 0.13, y * 1.003, z + 0.06),
                    (x + 0.13, y * 1.003, z + 0.06),
                    (x + 0.13, Y * 1.003, Z + 0.06),
                    (x - 0.13, Y * 1.003, Z + 0.06),
                ],
                "606361",
                "roof",
            )
    for x in [-24, -12, 0, 12, 24]:
        pipe((x, 0, 28.85), (x, 0, 29.82), 0.74, "5b605f", "metal")
        pipe((x, 0, 29.76), (x, 0, 30.2), 1.20, "848882", "metal", 12, 0.79)


def tender():
    chassis(47.4, 15, True)
    bufferbeam(23.6, 26.5, 16)
    box(0, 0, 12.79, 46.7, 19.2, 8.5, "74232d")
    for side in [-1, 1]:
        box(0, side * 9.72, 15.65, 44.3, 0.55, 12.65, "822835")
        for z in [10.2, 20.9]:
            box(0, side * 10.05, z, 42.1, 0.18, 0.42, "c79753", "metal")
        for x in [-20.95, 20.95]:
            box(x, side * 10.05, 15.55, 0.38, 0.17, 10.6, "c79753", "metal")
        for x in np.arange(-19, 21, 2.6):
            for z in [9.47, 21.65]:
                box(x, side * 10.01, z, 0.33, 0.2, 0.28, "947369", "metal")
        box(-15.5, side * 10.1, 15.7, 5.5, 0.35, 3.2, "272927", "metal")
        box(-15.5, side * 10.32, 15.7, 4.35, 0.08, 0.45, "c9a563")
        box(0, side * 10.12, 16, 4.8, 0.16, 0.55, "dbb167")
        pipe(
            (0, side * 10.12, 16.0), (0, side * 10.32, 16.0), 1.6, "cea66c", "metal", 12
        )
        pipe(
            (0, side * 10.35, 16.0), (0, side * 10.43, 16.0), 1.0, "9a3d38", "paint", 12
        )
        box(0, side * 8.92, 22.0, 45.5, 1.25, 0.5, "434441", "metal")
    livery_panel("tender_livery", 22.05, 10.50, 9.55, 21.85)
    for end in [-1, 1]:
        box(end * 22.1, 0, 15.6, 0.85, 18.6, 12.3, "7f2932")
        for y in [-7.4, 7.4]:
            wire((end * 22.78, y, 10), (end * 22.78, y, 21), 0.19, "b1976a")
    box(-16.3, 0, 20.3, 11.9, 17.6, 2.2, "424447", "metal")
    pipe((-16.3, 0, 21.2), (-16.3, 0, 22.21), 2.1, "575c59", "metal", 16)
    for y in [-3, 3]:
        wire((-20, y, 21.52), (-13, y, 21.52), 0.18, "928978")
    box(5.1, 0, 21.1, 29.8, 17, 0.50, "25282a")
    # Hand-built low-poly coal mound, with individual shiny fractured chunks.
    for i in range(250):
        x = rng.uniform(-9.5, 20.6)
        y = rng.uniform(-7.9, 7.9)
        z = 21.10 + 2.98 * (1 - (abs(y) / 8) ** 1.6) * (
            0.5 + 0.5 * sin((x + 9) / 31 * pi)
        )
        a = rng.random() * pi
        size = rng.uniform(0.45, 1.58)
        h = rng.uniform(0.40, 1.30)
        tone = rng.choice(["262b2d", "292e30", "34383a", "202325", "2e3131"])
        ring = [
            (
                x + size * cos(a + j * 2 * pi / 6),
                y + 0.8 * size * sin(a + j * 2 * pi / 6),
                z + (0.16 if j % 2 else -0.13),
            )
            for j in range(6)
        ]
        tip = (x + 0.15 * size, y - 0.14 * size, z + h)
        for j in range(6):
            face([ring[j], ring[(j + 1) % 6], tip], tone, "coal")


def render(source, idx, samples):
    theta = 2 * math.pi * idx / HEADINGS
    cos, sin = math.cos(theta), math.sin(theta)
    orient = np.array([[cos, -sin, 0], [-sin, -cos, 0], [0, 0, 1]], dtype="f")
    # Camera at Y<0 looks down at 45 degrees. Pre-scale the two depth axes
    # to recover the game's uncompressed ground plane and vertical sprite lift.
    proj = orient.copy()
    proj[1] *= 2**0.5
    proj[2] *= 2**0.5
    camcenter = np.array([0, 0, 15 * 2**0.5])
    sensor = {
        "type": "orthographic",
        "to_world": T.look_at(
            origin=camcenter + [0, -220, 220], target=camcenter, up=[0, 0, 1]
        )
        @ T.scale([52, 52, 1]),
        "sampler": {"type": "independent", "sample_count": samples},
        "film": {
            "type": "hdrfilm",
            "width": CELL,
            "height": CELL,
            "pixel_format": "rgba",
            "rfilter": {"type": "gaussian", "stddev": 0.45},
        },
    }
    scene = {
        "type": "scene",
        "integrator": {
            "type": "direct",
            "hide_emitters": True,
            "emitter_samples": 2,
            "bsdf_samples": 1,
        },
        "sensor": sensor,
        "fill": {
            "type": "constant",
            "radiance": {"type": "rgb", "value": [0.26, 0.31, 0.40]},
        },
        "key": {
            "type": "directional",
            "direction": [0.36, 0.48, -0.78],
            "irradiance": {"type": "rgb", "value": [3.25, 2.95, 2.58]},
        },
        "rim": {
            "type": "directional",
            "direction": [-0.5, -0.6, -0.7],
            "irradiance": {"type": "rgb", "value": [0.77, 0.87, 1.04]},
        },
    }
    for name, (v, faces, colors) in source.items():
        props = mi.Properties()
        props["face_normals"] = True
        attr = {"type": "mesh_attribute", "name": "vertex_color"}
        material = {
            "type": "blendbsdf",
            "weight": {
                "glass": 0.22,
                "metal": 0.16,
                "roof": 0.017,
                "coal": 0.006,
                "cloth": 0.015,
                "coach_livery": 0.015, "tender_livery": 0.025,
                "paint": 0.08,
            }[name],
            "base": {"type": "diffuse", "reflectance": attr},
            "sheen": {
                "type": "roughconductor",
                "material": "Al",
                "alpha": {
                    "glass": 0.17,
                    "metal": 0.24,
                    "roof": 0.51,
                    "coal": 0.46,
                    "cloth": 0.63,
                    "coach_livery": 0.35, "tender_livery": 0.35,
                    "paint": 0.29,
                }[name],
            },
        }
        livery = name.endswith("_livery")
        textured = livery or name in ("roof", "coal")
        if textured:
            path = Path(__file__).with_name("railway-materials") / (name.split("_")[0] + ".jpg")
            material["base"]["reflectance"] = {"type": "bitmap", "filename": str(path), "wrap_mode": "clamp"}
        # Both sides are visible on the deliberately thin rolled steel and glazing.
        props["bsdf"] = mi.load_dict({"type": "twosided", "bsdf": material})
        m = mi.Mesh(name, len(v), len(faces), props, has_vertex_texcoords=textured)
        q = mi.traverse(m)
        q["vertex_positions"] = (v @ proj.T).flatten()
        if livery:
            q["vertex_texcoords"] = np.tile([0, 0, 1, 0, 1, 1, 0, 1], len(v) // 4)
        elif name == "roof":
            q["vertex_texcoords"] = np.column_stack(((v[:,0] + 33.7) / 67.4, (v[:,1] + 10.56) / 21.12)).flatten()
        elif name == "coal":
            q["vertex_texcoords"] = np.column_stack(((v[:,0] + 11.1) / 33.3, (v[:,1] + 9.5) / 19)).flatten()
        q["faces"] = faces.flatten()
        q.update()
        m.add_attribute("vertex_color", 3, colors.flatten())
        scene[name] = m
    image = mi.render(mi.load_dict(scene))
    out = np.asarray(image)
    alpha = np.clip(out[:, :, 3:4], 0, 1)
    rgb = np.clip(out[:, :, :3] / np.maximum(alpha, 0.015), 0, 1)
    rgb = np.where(rgb < 0.0031308, rgb * 12.92, 1.055 * np.power(rgb, 1 / 2.4) - 0.055)
    return Image.fromarray(
        np.uint8(np.clip(np.concatenate((rgb, alpha), axis=2), 0, 1) * 255 + 0.5)
    )


def write_atlas(role, output, samples):
    meshes.clear()
    rng.seed(34817)
    (coach if role == "coach" else tender)()
    source = {
        kind: (
            np.asarray(vertices, dtype="f"),
            np.asarray(faces, dtype="uint32"),
            np.asarray(colors, dtype="f"),
        )
        for kind, (vertices, faces, colors) in meshes.items()
    }
    atlas = Image.new("RGBA", (8 * CELL, 4 * CELL))
    for index in range(HEADINGS):
        frame = render(source, index, samples)
        atlas.paste(frame, ((index % 8) * CELL, (index // 8) * CELL))
    name = "passenger-coach" if role == "coach" else "coal-tender"
    output.mkdir(exist_ok=True, parents=True)
    target = output / (name + ".webp")
    atlas.save(target, format="WEBP", quality=92, method=5, alpha_quality=100)
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--role", choices=("coach", "tender", "both"), default="both")
    parser.add_argument("--samples", type=int, default=128)
    parser.add_argument("--output", type=Path, default=ASSETS)
    args = parser.parse_args()
    if args.samples < 1:
        parser.error("--samples must be positive")
    dr.set_thread_count(5)
    for role in ("coach", "tender") if args.role == "both" else (args.role,):
        write_atlas(role, args.output, args.samples)
