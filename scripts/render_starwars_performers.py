"""Bake the six Star Wars performances from the registered 2x artwork.

Run with Python, NumPy and Pillow. All coordinates are in 256px design space.
The joint masks follow each painting's seams, so cloth, weapons and armor keep
their original highlights throughout the cycle.
"""

from math import cos, sin, pi, radians
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ART = Image.open(ROOT / "scripts/art/starwars-performers.webp").convert("RGBA")
SIZE = (512, 512)
CELL = 256
TAU = 2 * pi
BICUBIC = Image.Resampling.BICUBIC
Y, X = np.indices(SIZE)
X, Y = X / 2, Y / 2

# Inner arm seams (shoulder to glove) and shoulder/hand pivots, then the
# steps along the inseam and the lower edge of the coat. The sentinel's
# carbine belongs to the front arm and crosses the breastplate/trousers.
RIGS = [
    dict(
        near=[
            (102, 68),
            (115, 72),
            (113, 86),
            (105, 103),
            (101, 110),
            (97, 128),
            (100, 154),
            (66, 159),
            (69, 96),
        ],
        far=[(154, 69), (146, 75), (151, 95), (158, 108), (165, 123), (164, 155), (190, 156), (186, 83)],
        shoulder=(104, 76),
        hand=(88, 146),
        far_shoulder=(151, 76),
        hip=147,
        seam=[(147, 128), (166, 127), (188, 121), (234, 123)],
        knees=186,
        stride=39,
        lift=21,
    ),
    dict(
        near=[
            (106, 76),
            (116, 78),
            (111, 95),
            (108, 108),
            (106, 125),
            (110, 151),
            (98, 156),
            (93, 147),
            (96, 126),
            (95, 102),
        ],
        far=[(148, 76), (143, 86), (150, 110), (159, 124), (163, 148), (181, 150), (177, 108)],
        shoulder=(108, 83),
        hand=(102, 145),
        far_shoulder=(148, 84),
        hip=162,
        seam=[(162, 130), (184, 128), (211, 125), (236, 126)],
        knees=197,
        stride=36,
        lift=16,
    ),
    dict(
        near=[
            (100, 64),
            (114, 69),
            (111, 85),
            (102, 101),
            (104, 114),
            (112, 121),
            (123, 117),
            (144, 145),
            (147, 161),
            (137, 163),
            (115, 148),
            (103, 147),
            (94, 140),
            (89, 127),
            (83, 99),
        ],
        far=[(149, 69), (143, 76), (148, 97), (154, 111), (164, 131), (165, 149), (179, 152), (179, 95)],
        shoulder=(103, 76),
        hand=(106, 139),
        far_shoulder=(149, 79),
        hip=145,
        seam=[(145, 130), (162, 126), (187, 124), (236, 123)],
        knees=175,
        stride=36,
        lift=19,
    ),
    dict(
        near=[
            (105, 67),
            (115, 74),
            (112, 84),
            (108, 94),
            (101, 108),
            (96, 115),
            (96, 126),
            (107, 123),
            (106, 127),
            (92, 137),
            (76, 149),
            (71, 149),
            (75, 142),
            (80, 134),
            (81, 122),
            (85, 107),
            (89, 89),
        ],
        far=[(150, 68), (144, 75), (149, 99), (156, 112), (171, 137), (186, 145), (188, 102)],
        shoulder=(106, 77),
        hand=(87, 132),
        far_shoulder=(151, 78),
        hip=169,
        seam=[(169, 131), (190, 127), (212, 126), (237, 128)],
        knees=192,
        stride=40,
        lift=18,
    ),
]


def blank():
    return Image.new("RGBA", SIZE)


def local(row):
    x, y = row % 3 * 512, row // 3 * 512
    return ART.crop((x, y, x + 512, y + 512))


def polygon_mask(points):
    im = Image.new("1", SIZE)
    ImageDraw.Draw(im).polygon([(2 * x, 2 * y) for x, y in points], fill=1)
    return np.asarray(im)


def cut(pixels, region):
    layer = pixels.copy()
    layer[~region, 3] = 0
    pixels[region, 3] = 0
    return Image.fromarray(layer)


# The sleeves cover parts of the rib cage and the carbine crosses both thighs.
# Recover the hidden cloth inside these silhouettes before moving either arm.
TORSOS = [
    [
        (121, 29),
        (150, 29),
        (151, 65),
        (159, 83),
        (149, 108),
        (157, 128),
        (162, 149),
        (98, 149),
        (98, 130),
        (111, 111),
        (107, 91),
        (105, 78),
        (111, 64),
    ],
    [
        (115, 28),
        (153, 28),
        (150, 66),
        (157, 83),
        (150, 104),
        (151, 111),
        (166, 162),
        (78, 168),
        (88, 141),
        (96, 108),
        (99, 86),
        (100, 72),
    ],
    [
        (117, 29),
        (150, 30),
        (146, 64),
        (153, 77),
        (154, 91),
        (147, 111),
        (150, 123),
        (154, 155),
        (149, 167),
        (133, 166),
        (130, 150),
        (123, 155),
        (117, 167),
        (96, 166),
        (99, 146),
        (106, 123),
        (110, 108),
        (103, 85),
        (98, 71),
    ],
    [
        (105, 28),
        (150, 28),
        (149, 66),
        (155, 86),
        (147, 103),
        (155, 129),
        (165, 172),
        (59, 178),
        (76, 157),
        (103, 132),
        (115, 108),
        (110, 99),
        (104, 76),
    ],
]


def undercoat(pixels, original, row):
    torso = polygon_mask(TORSOS[row])
    # Existing head and the untouched bottom of the painting are preserved.
    band = (Y > 62) & (Y < [147, 161, 166, 168][row])
    pixels[band & ~torso, 3] = 0
    hole = band & torso & (pixels[:, :, 3] < 16) & (original[:, :, 3] > 100)
    # Some shoulder/waist overlap is necessary when the painted arm swings.
    # Fill each covered span from the same horizontal course of fabric.
    for y in np.flatnonzero(hole.any(axis=1)):
        valid = np.flatnonzero((pixels[y, :, 3] > 180) & torso[y])
        if len(valid):
            missing = np.flatnonzero(hole[y])
            if not len(missing):
                continue
            # Reflect an adjacent strip of the same material into each gap.
            edge = np.interp(missing, valid, valid, left=valid[0], right=valid[-1])
            donor = np.clip(np.rint(2 * edge - missing).astype(int), valid[0], valid[-1])
            for channel in range(3):
                pixels[y, missing, channel] = np.interp(donor, valid, pixels[y, valid, channel])
            pixels[y, missing, 3] = original[y, missing, 3]
    if row == 2:
        # The opposite greave supplies the ceramic plate under the carbine.
        for y in range(257, 333):
            blend = hole[y] & (X[y] < 129)
            source = np.clip((2 * (145 + (110 - X[y]) * 0.45)).astype(int), 278, 296)
            valid = blend & (original[y, source, 3] > 170)
            pixels[y, valid, :] = original[y, source[valid], :]
    return pixels


def rig(row):
    spec = RIGS[row]
    pixels = np.array(local(row))
    original = pixels.copy()
    near = cut(pixels, polygon_mask(spec["near"]))
    far = cut(pixels, polygon_mask(spec["far"]))
    undercoat(pixels, original, row)
    seam_y, seam_x = zip(*spec["seam"])
    split = np.interp(Y, seam_y, seam_x)
    legs = [(Y >= spec["hip"]) & (X < split), (Y >= spec["hip"]) & (X >= split)]
    near_leg, far_leg = [cut(pixels.copy(), mask) for mask in legs]
    # The moving torso overlaps both leg roots to hide the articulation.
    pixels[Y > spec["hip"] + 6, 3] = 0
    return Image.fromarray(pixels), near, far, near_leg, far_leg


def rotate(layer, degrees, pivot):
    return layer.rotate(degrees, BICUBIC, center=tuple(2 * v for v in pivot))


def rotate_point(point, pivot, degrees):
    a = radians(degrees)
    x, y = point[0] - pivot[0], point[1] - pivot[1]
    return (pivot[0] + cos(a) * x + sin(a) * y, pivot[1] - sin(a) * x + cos(a) * y)


def line(im, points, color, width):
    ImageDraw.Draw(im).line(
        [(round(2 * x), round(2 * y)) for x, y in points], fill=color, width=round(2 * width), joint="curve"
    )


def limb(layer, spec, phase, amount, lift, centre):
    # Stance moves backwards at ground speed. The knee advances in the
    # recovery stroke; ankle and toe rise then return before heel strike.
    wave = cos(TAU * phase)
    swing = max(0, -sin(TAU * phase))
    hip = spec["hip"]
    levels = np.array([hip, (hip + spec["knees"]) / 2, spec["knees"], 212, 236, 256])
    shifts = np.array([0, 0.18, 0.61, 0.88, 1, 1]) * (amount * wave + centre)
    shifts += np.array([0, 0.36, 1, 0.3, 0, 0]) * swing * 14
    height = levels - np.array([0, 0.2, 0.42, 0.9, 1, 1]) * lift * swing
    mesh = []
    for y in range(2 * hip, 512, 4):
        end = min(y + 4, 512)
        sy, ey = 2 * np.interp([y / 2, end / 2], height, levels)
        dx, ex = 2 * np.interp([sy / 2, ey / 2], levels, shifts)
        mesh.append(((0, y, 512, end), (-dx, sy, -ex, ey, 512 - ex, ey, 512 - dx, sy)))
    return layer.transform(SIZE, Image.Transform.MESH, mesh, BICUBIC)


def equipment(layer, row, col, hand, arm_angle):
    x, y = hand
    if row == 3:
        # The hilt and luminous edge share the hand's transform. A short
        # previous-angle ribbon appears in the two fastest stroke poses.
        angle = {9: -98, 10: -130, 11: -15, 12: 22, 13: 55}.get(col, 138 - arm_angle)
        theta = radians(angle)
        ray = (cos(theta), sin(theta))
        p = (x + 3 * ray[0], y + 3 * ray[1])
        q = (x + 61 * ray[0], y + 61 * ray[1])
        fx = blank()
        if col in (11, 12):
            ribbon = [p] + [
                (x + 61 * cos(radians(t)), y + 61 * sin(radians(t)))
                for t in range(angle - 22, angle + 1, 3)
            ]
            ImageDraw.Draw(fx).polygon([(2 * a, 2 * b) for a, b in ribbon], fill=(56, 160, 255, 75))
        line(fx, [p, q], (32, 158, 255, 180), 6)
        layer.alpha_composite(fx.filter(ImageFilter.GaussianBlur(6)))
        layer.alpha_composite(fx)
        line(layer, [p, q], (160, 241, 255, 255), 2.9)
        line(layer, [p, q], (248, 255, 255, 255), 1.15)
        line(layer, [(x - 3 * ray[0], y - 3 * ray[1]), p], "#8d9caa", 3.2)
    if row < 2 and 9 <= col <= 13:
        # Compact service blaster carried by both workers.
        slope = [-0.22, -0.10, -0.05, -0.28, -0.18][col - 9]
        tip = (x + 22, y + 22 * slope)
        line(layer, [(x - 4, y + 1), tip], "#192632", 4)
        line(layer, [(x - 2, y - 0.5), (tip[0] - 3, tip[1] - 1)], "#afbec4", 1.5)
        line(layer, [(x + 6, y + 1), (x + 3, y + 5)], "#493f33", 2.7)
        line(layer, [(tip[0] - 4, tip[1]), tip], "#7bd9f0", 1)
        if col == 11:
            line(layer, [tip, (tip[0] + 7, tip[1] - 1)], "#adf3ff", 2)
    elif row < 2 and 14 <= col <= 17:
        tip = (x + 13, y - 13)
        line(layer, [(x - 4, y + 4), tip], "#303239", 3.2)
        line(layer, [(x - 3, y + 3), tip], "#bbc6c4", 1.5)
        line(layer, [(tip[0] - 3, tip[1] - 4), tip, (tip[0] + 4, tip[1] + 1)], "#b9afa0", 3)


def person(row, layers, col):
    body, near, far, near_leg, far_leg = layers
    spec = RIGS[row]
    walking = 1 <= col <= 8 or col >= 18
    phase = (col - 1) / 8 if col < 18 else (col - 18) / 4
    wave = cos(TAU * phase) if walking else 0
    angle = wave * (12 if row == 2 else 19)
    far_angle = -wave * 16
    lean = wave * 1.5
    if 9 <= col <= 13:
        angles = ([38, 65, 77, 67, 36], [42, 67, 78, 60, 33], [18, 32, 37, 30, 17], [-38, -68, 78, 58, 26])
        angle = angles[row][col - 9]
        lean = [-1, -2, 3, 2, 1][col - 9]
        far_angle = ([12, 26, 46, 32, 15] if row != 3 else [10, 24, -29, -16, -7])[col - 9]
    if 14 <= col <= 17:
        angle = [35, 64, 22, 8][col - 14]
        far_angle = [9, 19, 27, 12][col - 14]
        lean = [1, -4, 7, 4][col - 14]
    if col >= 18:
        angle = 48 + 3 * wave
        far_angle = 24 - 4 * wave
    im = blank()
    if walking:
        for part, offset, centre in [(far_leg, 0.5, -14), (near_leg, 0, 14)]:
            im.alpha_composite(
                limb(part, spec, phase + offset, spec["stride"] * 0.81, spec["lift"], centre)
            )
    else:
        im.alpha_composite(far_leg)
        im.alpha_composite(near_leg)
    upper = blank()
    upper.alpha_composite(rotate(far, far_angle, spec["far_shoulder"]))
    upper.alpha_composite(body)
    hand = rotate_point(spec["hand"], spec["shoulder"], angle)
    if col >= 18:
        x, y = hand
        draw = ImageDraw.Draw(upper)
        draw.rounded_rectangle(
            (2 * (x - 7), 2 * (y - 4), 2 * (x + 14), 2 * (y + 12)),
            radius=5,
            fill="#70502f",
            outline="#352d29",
            width=3,
        )
        line(upper, [(x - 6, y), (x + 12, y)], "#c99d66", 2)
        for dx in (-2, 9):
            line(upper, [(x + dx, y - 3), (x + dx, y + 11)], "#b9ac91", 1.6)
    upper.alpha_composite(rotate(near, angle, spec["shoulder"]))
    equipment(upper, row, col, hand, angle)
    im.alpha_composite(rotate(upper, lean, (127, spec["hip"])))
    return im


def skiff(col):
    im = local(4)
    phase = (col - 1) * TAU / 8 if 1 <= col <= 8 else 0
    # Lift jets pulse at the back of the engine nacelles; the scarf and
    # rider bank into the attack independently of the chassis.
    running = 1 <= col <= 8
    glow = blank()
    thrust = 9 + 4 * sin(phase) if running else 4
    if col in (10, 11, 12):
        thrust = {10: 8, 11: 18, 12: 12}[col]
    for x, y in [(32, 156), (26, 188)]:
        line(glow, [(x, y), (x - thrust, y - 1)], (52, 186, 255, 185), 4.8)
        line(glow, [(x, y), (x - thrust * 0.64, y - 0.6)], (195, 249, 255, 225), 1.9)
    base = glow.filter(ImageFilter.GaussianBlur(4))
    base.alpha_composite(glow)
    pixels = np.array(im)
    rider = cut(
        pixels,
        polygon_mask(
            [
                (64, 132),
                (112, 109),
                (142, 114),
                (151, 140),
                (158, 156),
                (151, 166),
                (123, 173),
                (104, 173),
                (85, 167),
            ]
        ),
    )
    body = Image.fromarray(pixels)
    lean = 2.2 * sin(phase) if running else {9: -4, 10: -6, 11: 10, 12: 6, 13: 2}.get(col, 0)
    base.alpha_composite(rotate(rider, lean, (120, 168)))
    base.alpha_composite(body)
    pitch = 1.8 * cos(phase) if running else {9: 1, 10: 3, 11: -5, 12: -2, 13: 1}.get(col, 0)
    hover = round(3 * sin(phase))
    im = blank()
    im.alpha_composite(rotate(base, pitch, (129, 174)), (0, hover))
    return im


def cannon(col):
    pixels = np.array(local(5))
    turret = cut(
        pixels,
        polygon_mask(
            [(20, 82), (238, 80), (238, 144), (123, 145), (114, 150), (79, 150), (41, 144), (29, 137)]
        ),
    )
    wheels = [(45, 201, 18, 22), (93, 205, 20, 25), (143, 211, 23, 25)]
    phase = (col - 1) * TAU / 8 if 1 <= col <= 8 else 0
    # Drive wheels rotate in their own elliptical plane while the chassis
    # rides level. The turret recoils on its bearing, not around a wheel.
    im = Image.fromarray(pixels)
    for x, y, rx, ry in wheels:
        if not phase:
            continue
        w = im.crop((2 * (x - rx), 2 * (y - ry), 2 * (x + rx), 2 * (y + ry)))
        wheel = (
            w.resize((4 * ry, 4 * ry), BICUBIC).rotate(-phase * 180 / pi, BICUBIC).resize(w.size, BICUBIC)
        )
        mask = Image.new("L", w.size)
        ImageDraw.Draw(mask).ellipse((2, 2, w.width - 3, w.height - 3), fill=255)
        im.paste(wheel, (2 * (x - rx), 2 * (y - ry)), mask)
    recoil = {9: 0, 10: 1, 11: -10, 12: -6, 13: -2}.get(col, 0)
    elev = {9: 2, 10: 3, 11: 2, 12: 1, 13: 0}.get(col, 0)
    head = rotate(turret, elev, (91, 143))
    if col in (10, 11):
        muzzle = rotate_point((227, 113), (91, 143), elev)
        fx = blank()
        x, y = muzzle
        line(fx, [(x - 1, y), (x + (10 if col == 11 else 2), y)], (186, 107, 255, 235), 5)
        head.alpha_composite(fx.filter(ImageFilter.GaussianBlur(6)))
        head.alpha_composite(fx)
        line(head, [(x, y), (x + (8 if col == 11 else 1), y)], "#f6e5ff", 2)
    im.alpha_composite(head, (2 * recoil, round(1.8 * sin(phase))))
    return im


def bake():
    sheet = Image.new("RGBA", (CELL * 22, CELL * 6))
    for row in range(6):
        layers = rig(row) if row < 4 else None
        for col in range(22 if row < 2 else 14):
            frame = person(row, layers, col) if row < 4 else skiff(col) if row == 4 else cannon(col)
            frame = frame.resize((CELL, CELL), Image.Resampling.LANCZOS)
            sheet.alpha_composite(frame, (col * CELL, row * CELL))
    sheet.save(ROOT / "assets/units/starwars-performers.webp", lossless=True, method=5)


if __name__ == "__main__":
    bake()
