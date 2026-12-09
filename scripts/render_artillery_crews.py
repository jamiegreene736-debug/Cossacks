"""Bake field-gun crew poses from the isolated English and Ottoman paintings."""

from math import cos, hypot, pi, sin, sqrt
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
# Landmark coordinates refer to this working size. Both nations have the same
# viewport, wheel-ground contact and registration in every exported cell.
SOURCE = (
    Image.open(ROOT / "scripts/art/field-artillery-parts.webp")
    .convert("RGBA")
    .resize((1000, 667), Image.Resampling.LANCZOS)
)
CELL = (336, 224)
TAU = 2 * pi
# Each outline follows the lower hem of the coat to the open hip. The near
# trouser leg supplies both legs; the far copy is set back and shaded.
# Landmarks are the painted hip, knee, ankle and the start of the inside seam.
CREWS = [
    [
        (
            (350, 0, 684, 325),
            [
                (390, 201),
                (422, 213),
                (484, 247),
                (507, 174),
                (523, 151),
                (544, 151),
                (565, 166),
                (600, 150),
                (684, 145),
            ],
            (522, 161),
            (572, 208),
            (574, 291),
            (544, 205),
        ),
        (
            (679, 5, 1000, 320),
            [
                (690, 172),
                (742, 188),
                (751, 205),
                (797, 234),
                (811, 199),
                (824, 164),
                (843, 148),
                (861, 164),
                (923, 148),
                (999, 146),
            ],
            (831, 159),
            (888, 201),
            (880, 284),
            (856, 210),
        ),
    ],
    [
        (
            (347, 330, 683, 659),
            [
                (355, 550),
                (400, 553),
                (412, 568),
                (482, 599),
                (506, 536),
                (511, 528),
                (521, 539),
                (545, 523),
                (565, 517),
                (593, 493),
                (682, 483),
            ],
            (523, 507),
            (567, 557),
            (572, 630),
            (538, 578),
        ),
        (
            (676, 342, 1000, 660),
            [
                (678, 504),
                (737, 523),
                (745, 540),
                (806, 575),
                (816, 529),
                (827, 502),
                (841, 512),
                (866, 526),
                (880, 511),
                (903, 499),
                (999, 485),
            ],
            (832, 496),
            (885, 548),
            (879, 625),
            (855, 573),
        ),
    ],
]


def isolated(image, polygon):
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).polygon(polygon, fill=255)
    out = image.copy()
    out.putalpha(ImageChops.multiply(image.getchannel("A"), mask))
    return out


def strip_warp(image, levels, dest_y, shift_x):
    """Carry the painted cloth between joints and keep the boot sole level."""
    w, h = image.size
    mesh = []
    for y in range(0, h, 3):
        bottom = min(h, y + 3)
        sy, ey = np.interp([y, bottom], dest_y, levels)
        dx, ex = np.interp([sy, ey], levels, shift_x)
        mesh.append(((0, y, w, bottom), (-dx, sy, -ex, ey, w - ex, ey, w - dx, sy)))
    return image.transform(
        image.size, Image.Transform.MESH, mesh, Image.Resampling.BICUBIC
    )


def make_crew(nation, role):
    box, hem, hip, knee, ankle, seam = CREWS[nation][role]
    ox, oy, right, bottom = box

    def local(points):
        return [(x - ox, y - oy) for x, y in points]

    figure = SOURCE.crop(box)
    if role == 0:
        figure = isolated(
            figure,
            [
                (60, 0),
                (right - ox, 0),
                (right - ox, 160),
                (270, 185),
                (290, bottom - oy),
                (0, bottom - oy),
                (0, 230),
                (50, 135),
            ],
        )
    else:
        figure = isolated(
            figure,
            [
                (100, 0),
                (right - ox, 0),
                (right - ox, bottom - oy),
                (0, bottom - oy),
                (0, 190),
                (85, 127),
            ],
        )
    body = isolated(
        figure, local([(ox, oy), (right, oy)] + list(reversed(hem)) + [(ox, hem[0][1])])
    )
    leg = isolated(
        figure,
        local(
            [
                (hip[0] - 14, hip[1] - 9),
                (hip[0] + 25, hip[1] - 6),
                (knee[0] + 30, knee[1] - 16),
                (ankle[0] + 57, bottom),
                (ankle[0] - 28, bottom),
                seam,
                (hip[0] - 20, hip[1] + 20),
            ]
        ),
    )
    # Extend the breeches beneath the coat so a high passing knee never opens
    # a triangular hole. Visible folds, gaiters, and boots come from the art.
    backing = Image.new("RGBA", figure.size)
    draw = ImageDraw.Draw(backing)
    fabric = (191, 166, 132, 255) if nation == 0 else (53, 49, 55, 255)
    draw.polygon(
        local(
            [
                (hip[0] - 10, hip[1] - 11),
                (hip[0] + 11, hip[1] - 12),
                (knee[0] + 14, knee[1] - 9),
                (knee[0] + 7, knee[1] + 7),
                (knee[0] - 14, knee[1] + 5),
                (hip[0] - 12, hip[1] + 9),
            ]
        ),
        fill=fabric,
    )
    backing.alpha_composite(leg)
    dark = backing.convert("RGB").point(lambda c: round(c * 0.75)).convert("RGBA")
    dark.putalpha(backing.getchannel("A"))
    joints = local([hip, knee, ankle])
    return body, [(dark, joints), (backing, joints)], joints[0]


def crew_pose(rig, phase, mode, stride_pixels, push):
    body, legs, (cx, cy) = rig
    w, h = body.size
    walk = mode == "walk"
    wave = sin(phase * TAU)
    breath = (1 - cos(phase * TAU)) / 2
    bob = -4.5 * abs(wave) if walk else -2.3 * breath
    lean = 4.0 * wave if walk else 5.5 * breath
    if mode == "fire":
        lean, bob = -15, 4
    out = Image.new("RGBA", body.size)
    for i, (part, (hip, knee, ankle)) in enumerate(legs):
        t = (phase + i / 2) % 1
        # The planted ankle moves backwards at the exact speed of the axle.
        # During recovery the knee lifts and the foot swings through.
        reach = (
            stride_pixels * (0.25 - t)
            if t < 0.5
            else -stride_pixels * 0.25 * cos(TAU * (t - 0.5))
        )
        lift = 24 * sin(TAU * (t - 0.5)) if t > 0.5 else 0
        spread = (1 if i else -1) * 27
        ax = cx - (23 if push else 9) + (reach if walk else spread) + (0 if i else -9)
        ay = ankle[1] - (lift if walk else 0) - (0 if i else 4)
        hx, hy = hip[0], hip[1] + bob
        dx, dy = ax - hx, ay - hy
        d = max(1, hypot(dx, dy))
        femur, shin = (
            hypot(knee[0] - hip[0], knee[1] - hip[1]),
            hypot(ankle[0] - knee[0], ankle[1] - knee[1]),
        )
        along = (femur**2 - shin**2 + d * d) / (2 * d)
        bend = sqrt(max(0, femur * femur - along * along))
        kx, ky = hx + (dx * along + dy * bend) / d, hy + (dy * along - dx * bend) / d
        levels = [0, hip[1], knee[1], ankle[1], h]
        ys = [0, hy, max(hy + 4, min(ay - 4, ky)), ay, h + ay - ankle[1]]
        out.alpha_composite(
            strip_warp(
                part, levels, ys, [0, 0, kx - knee[0], ax - ankle[0], ax - ankle[0]]
            )
        )
    upper = strip_warp(
        body,
        [0, cy * 0.55, cy, h],
        [bob, cy * 0.55 + bob, cy + bob, h + bob],
        [lean * 1.4, lean, 0, -lean * 0.4],
    )
    # The loader lifts the working end of his rammer with his forearm. Keep
    # the elbow end of the painting anchored to the shoulder.
    if not push:
        reach = (5 * wave if walk else 24 * breath) if mode != "fire" else -9
        upper = strip_warp(
            upper.transpose(Image.Transpose.TRANSPOSE),
            [0, cx - 14, cx + 32, w],
            [0, cx - 14, cx + 32, w],
            [0, 0, -reach * 0.45, -reach],
        ).transpose(Image.Transpose.TRANSPOSE)
    out.alpha_composite(upper)
    return out


def gun_paint(nation, phase, moving):
    # Paint each visible spoke field in its own ellipse; occluding barrel,
    # axle boxes and the overlapping near tyre stay in their original layer.
    top = 0 if nation == 0 else 330
    gun = SOURCE.crop((0, top, 403, top + 325))
    gun = isolated(
        gun, [(0, 0), (403, 0), (403, 200), (352, 235), (316, 325), (0, 325)]
    )
    if not moving:
        return gun
    source = np.asarray(gun)
    out = source.copy()
    h, w = out.shape[:2]
    y, x = np.mgrid[:h, :w]
    wheels = [
        (249, 140 if nation == 0 else 143, 70, 81),
        (226, 222 if nation == 0 else 228, 79, 85),
    ]
    near_x, near_y, near_rx, near_ry = wheels[1]
    near = ((x - near_x) / near_rx) ** 2 + ((y - near_y) / near_ry) ** 2
    for index, (cx, cy, rx, ry) in enumerate(wheels):
        nx, ny = (x - cx) / rx, (y - cy) / ry
        r = nx * nx + ny * ny
        mask = (r < 0.90) & (r > 0.042)
        if index == 0:
            mask &= (near > 1.15) & ((y < cy - 37) | (y > cy + 25))
        angle = (phase * 5 % 1) * TAU / 12
        sx = (
            np.rint(cx + rx * (nx * cos(angle) + ny * sin(angle)))
            .astype(int)
            .clip(0, w - 1)
        )
        sy = (
            np.rint(cy + ry * (-nx * sin(angle) + ny * cos(angle)))
            .astype(int)
            .clip(0, h - 1)
        )
        out[mask] = source[sy[mask], sx[mask]]
    return Image.fromarray(out)


def place(canvas, part, x, y, scale):
    size = tuple(round(v * scale) for v in part.size)
    canvas.alpha_composite(
        part.resize(size, Image.Resampling.LANCZOS), (round(x), round(y))
    )


def frame(nation, rigs, mode, phase):
    cell = Image.new("RGBA", CELL)
    shadow = Image.new("RGBA", CELL)
    pen = ImageDraw.Draw(shadow)
    for ellipse, opacity in [
        ((76, 185, 284, 202), 30),
        ((160, 185, 267, 198), 50),
        ((20, 190, 114, 203), 34),
    ]:
        pen.ellipse(ellipse, fill=(35, 28, 23, opacity))
    cell.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(3)))
    # The man at the breech bears against the gun. The rammer works on the
    # near side where the carriage leaves a clear view of his hands and boots.
    loader_scale, pusher_scale = 0.49, 0.48
    loader = crew_pose(rigs[0], (phase + 0.32) % 1, mode, 96 / loader_scale, False)
    pusher = crew_pose(rigs[1], phase, mode, 96 / pusher_scale, True)
    place(cell, pusher, 44, 54, pusher_scale)
    gun = gun_paint(nation, phase, mode == "walk")
    place(
        cell, gun, 130 - (5 if mode == "fire" else 0), 48 if nation == 0 else 46, 0.47
    )
    place(cell, loader, -23, 42 if nation == 0 else 40, loader_scale)
    if mode == "fire":
        # A short luminous flash reads at normal zoom. Battle smoke expands
        # separately in the effects pass.
        x, y = 307, 101 if nation == 0 else 102
        fx = ImageDraw.Draw(cell)
        fx.polygon(
            [
                (x, y - 3),
                (x + 8, y - 6),
                (x + 6, y - 2),
                (x + 22, y - 4),
                (x + 12, y),
                (x + 16, y + 4),
                (x + 6, y + 2),
                (x, y + 4),
            ],
            fill=(238, 145, 61, 220),
        )
        fx.polygon(
            [(x, y - 2), (x + 14, y - 2), (x + 4, y + 1), (x, y + 2)],
            fill=(255, 237, 168, 250),
        )
    return cell


def main():
    poses = (
        [("idle", 0), ("fire", 0)]
        + [("walk", i / 12) for i in range(12)]
        + [("idle", i / 8) for i in range(1, 8)]
    )
    atlas = Image.new("RGBA", (len(poses) * CELL[0], CELL[1] * 2))
    for nation in range(2):
        rigs = [make_crew(nation, r) for r in range(2)]
        for i, (mode, phase) in enumerate(poses):
            atlas.paste(
                frame(nation, rigs, mode, phase), (i * CELL[0], nation * CELL[1])
            )
    atlas.save(ROOT / "assets/units/field-artillery.webp", lossless=True, method=6)


if __name__ == "__main__":
    main()
