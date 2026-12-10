"""Bake the Nightmare Circus paintings into registered walk and attack poses."""

from math import cos, pi, sin
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parents[1]
MASTER = Image.open(ROOT / "scripts/art/circus-performers.webp").convert("RGBA")
CELL = 256
# Traces and pivots are in 256px pose space; render at double size before filtering.
# For each arm: outline, shoulder socket, elbow. The hammer and dispenser move
# with their owners' hands. The leftmost leg in each portrait is the near leg.
# fmt: off
RIGS = [
    dict(near=([(98,64),(111,71),(106,86),(96,99),(95,150),(75,158),(71,93)],(102,70),(87,99)),
         far=([(143,67),(158,74),(173,111),(182,156),(162,159),(160,126),(149,103)],(147,75),(156,102)), hip=132,seam=129, step=24,lift=10, rock=3),
    dict(near=([(101,77),(117,78),(114,95),(102,118),(93,129),(94,156),(72,160),(70,106)],(110,82),(91,111)),
         far=([(151,79),(165,81),(187,109),(193,158),(170,160),(168,129),(158,121)],(155,83),(171,111)),hip=142,seam=133,step=33,lift=22,rock=7),
    dict(near=([(104,76),(116,77),(112,89),(102,110),(95,131),(99,161),(80,167),(81,132)],(109,80),(99,109)),
         far=([(142,79),(148,80),(150,106),(175,137),(174,161),(163,163),(160,140),(143,115)],(145,83),(147,111)),hip=140,seam=129,step=28,lift=13,rock=3),
    dict(near=([(96,78),(111,83),(104,103),(92,119),(84,151),(99,163),(106,160),(119,164),(124,175),(113,190),(85,199),(76,188),(92,169),(68,153),(58,143),(65,114)],(101,85),(81,117)),
         far=([(155,81),(170,89),(186,119),(194,159),(173,169),(167,135),(157,118)],(158,88),(174,118)),hip=148,seam=135,step=19,lift=9,rock=5),
    dict(near=([(95,84),(108,85),(106,99),(92,118),(86,139),(90,158),(73,163),(66,149),(74,114)],(101,87),(86,115)),
         far=([(151,83),(158,87),(164,115),(181,143),(185,161),(169,165),(164,144),(151,125)],(154,88),(158,119)),hip=144,seam=129,step=24,lift=15,rock=4),
    dict(near=([(98,81),(115,86),(109,102),(96,118),(91,133),(92,156),(74,170),(66,158),(70,130),(76,109)],(105,88),(87,113)),
         far=([(153,83),(163,86),(165,102),(164,55),(182,46),(213,54),(218,95),(194,123),(185,132),(167,133),(156,121)],(157,92),(169,120)),hip=147,seam=135,step=20,lift=12,rock=6),
]
# (near upper rotation, elbow flex, far rotation, torso lean, knee compression).
# Anticipation, held windup, contact, follow-through, recoil and return.
ATTACK = [
    [(22,18,5,-2,1),(48,35,15,-3,3),(54,41,18,2,4),(47,39,13,-4,3),(29,30,8,-2,2),(12,12,2,0,1)],
    [(-20,32,-8,-5,6),(-39,52,-15,-10,12),(68,27,42,11,9),(78,5,53,13,10),(42,15,25,6,6),(17,11,7,2,3)],
    [(-22,42,6,-3,3),(-43,85,10,-6,5),(71,32,-22,9,6),(89,-9,-28,10,7),(41,12,-10,5,4),(16,12,2,2,2)],
    [(45,57,-9,-4,4),(87,82,-22,-9,10),(64,-3,30,10,13),(39,-14,39,13,14),(20,12,14,5,7),(8,9,5,1,2)],
    [(15,48,10,-3,3),(10,79,19,-6,6),(64,36,33,6,4),(70,22,27,7,5),(37,28,14,2,3),(14,17,4,0,1)],
    [(10,16,-17,-3,5),(17,26,-32,-5,8),(34,15,-53,4,10),(21,9,-64,-5,8),(13,10,-35,-3,5),(6,6,-13,-1,2)],
]
# fmt: on
S = 2
SIZE = (S * CELL, S * CELL)
RESAMPLE = Image.Resampling.BICUBIC


def polygon(points):
    image = Image.new("L", SIZE)
    ImageDraw.Draw(image).polygon(
        [(round(x * S), round(y * S)) for x, y in points], fill=255
    )
    return np.asarray(image) > 0


def layer(pixels, mask):
    out = pixels.copy()
    out[~mask] = 0
    return Image.fromarray(out)


def cut_rig(row):
    rig = RIGS[row]
    x, y = (row % 3) * SIZE[0], (row // 3) * SIZE[1]
    source = MASTER.crop((x, y, x + SIZE[0], y + SIZE[1]))
    pixels = np.array(source)
    yy, xx = np.indices(pixels.shape[:2]) / S
    near, far = (polygon(rig[key][0]) for key in ("near", "far"))
    arms = near | far
    # Patch the small area of garment behind the foreground arm, restricted to
    # the tunic and breeches. No painted background can enter the silhouette.
    support = polygon(
        [
            (rig["near"][1][0] + 3, rig["near"][1][1]),
            (rig["far"][1][0] - 2, rig["far"][1][1]),
            (150, 130),
            (162, 182),
            (139, 190),
            (132, 168),
            (116, 191),
            (96, 192),
            (101, 155),
            (113, 120),
        ]
    )
    repair = arms & support & (pixels[:, :, 3] > 12)
    nearest = distance_transform_edt(
        arms | (pixels[:, :, 3] < 180), return_distances=False, return_indices=True
    )
    cloth = pixels.copy()
    cloth[arms] = 0
    cloth[repair] = pixels[tuple(nearest[:, repair])]
    hip = rig["hip"]
    seam = rig["seam"] - np.clip((yy - hip) * 0.10, 0, 9)
    legs = [layer(cloth, (yy >= hip - 5) & half) for half in [xx < seam, xx >= seam]]
    return (
        source,
        layer(cloth, yy < hip + 7),
        legs,
        [layer(pixels, near), layer(pixels, far)],
    )


def rotate(image, angle, point):
    return image.rotate(angle, RESAMPLE, center=(point[0] * S, point[1] * S))


def offset(image, dx, dy):
    return image.transform(
        SIZE, Image.Transform.AFFINE, (1, 0, -dx * S, 0, 1, -dy * S), RESAMPLE
    )


def bent_leg(image, hip, reach, lift, knee, body_y):
    # Inverse strip map through hip, knee, ankle and sole. The planted sole
    # travels back as the body advances; the returning knee clears the floor.
    src = np.array([0, hip - 5, hip + 10, hip + 35, 215, 229, 256], dtype=float) * S
    dst = src + S * np.array(
        [body_y, body_y, body_y, body_y - lift * 0.4, -lift, -lift, -lift]
    )
    dx = [0, 0, reach * 0.12, knee + reach * 0.38, reach * 0.86, reach, reach]
    mesh = []
    for top in range(0, SIZE[1], 5):
        bottom = min(SIZE[1], top + 5)
        a, b = np.interp([top, bottom], dst, src)
        left, right = -S * np.interp([a, b], src, dx)
        mesh.append(
            (
                (0, top, SIZE[0], bottom),
                (left, a, right, b, SIZE[0] + right, b, SIZE[0] + left, a),
            )
        )
    return image.transform(SIZE, Image.Transform.MESH, mesh, RESAMPLE)


def paint_prop(image, row, combat, work):
    # Small hand props sit behind the glove and follow the elbow transform.
    prop = Image.new("RGBA", SIZE)
    d = ImageDraw.Draw(prop)

    def shape(pts, fill):
        d.polygon([(x * S, y * S) for x, y in pts], fill=fill)

    if row == 2:
        shape(
            [(89, 149), (94, 147), (100, 157), (102, 172), (100, 179), (96, 162)],
            "#526269",
        )
        shape([(94, 151), (98, 156), (101, 172), (99, 169)], "#dbe5dd")
        shape([(86, 151), (95, 146), (96, 149), (88, 154)], "#a08657")
    if row == 0 and combat:
        shape(
            [
                (85, 142),
                (90, 141),
                (94, 149),
                (98, 161),
                (94, 163),
                (88, 151),
                (83, 149),
            ],
            "#554431",
        )
        shape([(89, 148), (94, 146), (101, 162), (97, 164)], "#67737b")
        shape([(94, 147), (95, 148), (101, 161), (100, 162)], "#d2c9a5")
    if row == 0 and work:
        shape([(84, 143), (87, 142), (93, 163), (90, 164)], "#956b3f")
        shape([(86, 160), (98, 156), (101, 162), (88, 166)], "#868b88")
    prop.alpha_composite(image)
    return prop


def paint(row, parts, col):
    original, torso, legs, arms = parts
    r = RIGS[row]
    step = 1 <= col <= 8
    attack = 9 <= col <= 14
    work = row == 0 and col >= 15
    wave = cos(2 * pi * (col - 1) / 8) if step else 0
    swing = sin(2 * pi * (col - 1) / 8) if step else 0
    near_angle, elbow, far_angle, lean, drop = 0, 0, 0, 0, 0
    if step:
        near_angle, elbow, far_angle = -20 * wave, 8 + 6 * swing, 18 * wave
        lean, drop = r["rock"] * 0.35 * wave, -r["rock"] * abs(swing)
    elif attack:
        near_angle, elbow, far_angle, lean, drop = ATTACK[row][col - 9]
    elif work:
        near_angle, elbow, far_angle, lean, drop = [
            (39, 66, -6, -3, 3),
            (61, -3, 16, 7, 7),
        ][col - 15]
    elif col >= 15:
        near_angle, elbow, far_angle, lean, drop = [
            (2, 2, -1, -0.8, -1),
            (-2, 1, 1, 0.8, 1),
        ][col - 15]
    if col == 0 and row != 2:
        return original.resize((CELL, CELL), Image.Resampling.LANCZOS)
    upper = Image.new("RGBA", SIZE)
    upper.alpha_composite(rotate(arms[1], far_angle, r["far"][1]))
    upper.alpha_composite(torso)
    arm = paint_prop(arms[0], row, attack, work)
    # Overlap the forearm cuff across the elbow so it stays attached when bent.
    elbow_y = r["near"][2][1]
    fore = arm.crop((0, (elbow_y - 3) * S, SIZE[0], SIZE[1]))
    sleeve = arm.copy()
    sleeve.paste((0, 0, 0, 0), (0, (elbow_y + 4) * S, SIZE[0], SIZE[1]))
    fore_layer = Image.new("RGBA", SIZE)
    fore_layer.paste(fore, (0, (elbow_y - 3) * S))
    sleeve.alpha_composite(rotate(fore_layer, elbow, r["near"][2]))
    upper.alpha_composite(rotate(sleeve, near_angle, r["near"][1]))
    upper = offset(rotate(upper, -lean, (128, r["hip"])), 0, drop)
    out = Image.new("RGBA", SIZE)
    for index in [1, 0]:
        sign = 1 if index == 0 else -1
        reach = sign * ((14 + wave * r["step"]) if step else -drop * 0.28)
        lift = max(0, swing * sign) * r["lift"] if step else 0
        knee = lift * 0.65 + drop * 0.55
        out.alpha_composite(bent_leg(legs[index], r["hip"], reach, lift, knee, drop))
    out.alpha_composite(upper)
    return out.resize((CELL, CELL), Image.Resampling.LANCZOS)


def main():
    sheet = Image.new("RGBA", (CELL * 17, CELL * 6))
    for row in range(6):
        parts = cut_rig(row)
        for col in range(17):
            sheet.alpha_composite(paint(row, parts, col), (col * CELL, row * CELL))
    sheet.save(
        ROOT / "assets/units/nightmare-circus-performers.webp", lossless=True, method=4
    )


if __name__ == "__main__":
    main()
