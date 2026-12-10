"""Bake the Hogwarts illustrator's wizard into a foot-registered articulated atlas."""
from math import cos, pi, sin, sqrt
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageEnhance

UNITS = Path(__file__).resolve().parents[1] / "assets/units"
SHEET = Image.open(UNITS / "hogwarts-magic.webp").convert("RGBA")
CELL = (400, 352)
CONTACT = (200, 320)
STEPS = 20
Y, X = np.mgrid[:352, :400]


def painting(column):
    x = column * 362
    return SHEET.crop((x, 0, x + 362, 342))


def cut(image, points):
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    result = image.copy()
    result.putalpha(ImageChops.multiply(image.getchannel("A"), mask))
    return result


def finish(image):
    # Bring out the blue-black wool and warm brass without tinting the face.
    data = np.asarray(image).astype(float)
    r, g, b = data[:, :, 0], data[:, :, 1], data[:, :, 2]
    wool = np.clip((10 - (r - b)) / 12, 0, 1) * np.clip((135 - r) / 33, 0, 1)
    data[:, :, :3] = data[:, :, :3] * (1.08 + wool[:, :, None] *
        np.array([0.07, 0.16, 0.46])) + wool[:, :, None] * np.array([1, 2, 5])
    return Image.fromarray(np.uint8(np.clip(data, 0, 255)))


def sample(image, sx, sy):
    # Bilinear filtering in premultiplied alpha preserves the fine hem and wand.
    coords = [np.clip(sx, 0, image.width - 1.001), np.clip(sy, 0, image.height - 1.001)]
    ix, iy = [np.floor(v).astype(int) for v in coords]
    fx, fy = [(v - i)[:, :, None] for v, i in zip(coords, (ix, iy))]
    pixels = np.asarray(image.convert("RGBa"), dtype=float)
    sampled = ((1-fy)*((1-fx)*pixels[iy, ix] + fx*pixels[iy, ix+1]) +
               fy*((1-fx)*pixels[iy+1, ix] + fx*pixels[iy+1, ix+1]))
    return Image.frombytes(
        "RGBa", CELL, np.uint8(sampled).tobytes()).convert("RGBA")


# Follow the collar, hatband and lapel of each original painting. A braided
# teal stole and a brass brooch remain legible at ordinary campaign zoom.
def costume(image, column):
    collar, tip, band, pin = [
        ((155,89),(161,171), [(147,59),(161,56),(181,49)], (157,100)),
        ((160,92),(143,168), [(159,63),(175,59),(191,53)], (158,104)),
        ((118,99),(93,166), [(116,69),(129,66),(146,60)], (115,111)),
        ((178,112),(153,185), [(180,86),(194,83),(211,81)], (177,125)),
    ][column]
    x,y = collar
    tx,ty = tip
    d = ImageDraw.Draw(image)
    d.polygon([(x-5,y),(x+4,y+3),(tx+3,ty),(tx-2,ty+4)], fill="#284a50")
    d.line([(x-4,y+2),(tx-1,ty+2)], fill="#90b3a4", width=2)
    d.line(band, fill="#be985e", width=2)
    x,y = pin
    d.ellipse((x-3,y-3,x+3,y+3), fill="#6c4b2f", outline="#e7bd76")
    d.point((x-1,y-1), fill="#ffebb3")
    return image


walking = costume(finish(painting(1)), 1)
# The original near leg includes a complete boot, trouser cuff and knee.
leg = cut(walking, [(151,184),(164,181),(185,197),(188,220),(199,239),(199,278),
                    (203,297),(224,298),(225,318),(179,318),(175,291),(174,250),
                    (164,243),(149,217),(144,201)])
far_leg = ImageEnhance.Brightness(leg).enhance(.70)
# Trace the tail and satchel over the hips, leaving both legs free to articulate.
coat = cut(walking, [(0,0),(295,0),(295,195),(200,205),(189,202),(182,190),
                     (173,185),(165,193),(153,187),(143,205),(127,228),(114,242),
                     (96,254),(80,273),(54,272),(0,257)])


def draw_leg(phase, far, hip_y):
    # Stance moves backwards linearly at ground speed. The returning foot lifts
    # through the knee before the heel comes down for the next contact.
    if phase < .5:
        forward = 1 - 4 * phase
        lift = 0
    else:
        progress = (phase - .5) * 2
        forward = -cos(pi * progress)
        lift = 19 * sin(pi * progress) ** 1.3
    hip_x = CONTACT[0] + (5 if far else -4)
    ankle_x = hip_x + 42 * forward
    ankle_y = CONTACT[1] - (18 if far else 15) - lift
    dx, dy = ankle_x - hip_x, ankle_y - hip_y
    length = np.hypot(dx, dy)
    bend = sqrt(max(0, 62 ** 2 - (length / 2) ** 2))
    knee_x = (hip_x + ankle_x) / 2 + bend * dy / length
    knee_y = (hip_y + ankle_y) / 2 - bend * dx / length
    # Map cross-sections through hip, knee and ankle to the painted trouser.
    src_y = np.interp(Y, [0, hip_y, knee_y, ankle_y, ankle_y+16, 352],
                     [0, 188, 240, 300, 316, 342])
    center_x = np.interp(Y, [hip_y, knee_y, ankle_y], [hip_x, knee_x, ankle_x])
    src_x = X - center_x + np.interp(src_y, [188, 240, 300], [161, 184, 189])
    return sample(far_leg if far else leg, src_x, src_y)


def walk(phase):
    angle = 2*pi*phase
    rise = 3 * sin(angle) ** 2
    body_y = 3 - rise
    canvas = draw_leg((phase+.5) % 1, True, 188 + body_y)
    canvas.alpha_composite(draw_leg(phase, False, 188 + body_y))
    sx, sy = X - (CONTACT[0] - 163), Y - body_y
    # Momentum tapers from the free coat hem into the pinned shoulder. The
    # sleeve counter-swings against the lead knee while the hat stays quiet.
    hem = np.clip((sy - 153)/116, 0, 1) * np.clip((173 - sx)/87, 0, 1)
    sleeve = np.exp(-(((sx-123)/43)**2 + ((sy-160)/28)**2))
    wand = np.exp(-(((sx-218)/49)**2 + ((sy-151)/36)**2))
    sx = sx - hem*(13 + 9*sin(angle-.7)) + sleeve*9*cos(angle) - wand*6*cos(angle)
    sy = sy - hem*4*cos(angle-.7) + sleeve*3*sin(angle) + wand*2*sin(angle)
    canvas.alpha_composite(sample(coat, sx, sy))
    return canvas


def still(column, feet_x, feet_y):
    source = costume(finish(painting(column)), column)
    if column == 2:
        # Recover the trailing cape across the source cell boundary and replace
        # the cut-off lightning strip with a tight glint at the wand tip.
        extended = SHEET.crop((2*362-58,0,2*362+252,342))
        extended.paste(source.crop((0,0,252,342)), (58,0))
        source = cut(extended, [(60,0),(310,0),(310,342),(0,342),(0,260),(0,188),(60,151)])
        d = ImageDraw.Draw(source)
        d.line([(295,116),(304,114)], fill="#936e42", width=2)
        d.line([(304,109),(304,119)], fill="#bdbaff", width=2)
        d.line([(300,114),(308,114)], fill="#ede9ff", width=2)
        feet_x += 58
    if column == 3:  # The previous cell's lightning crosses this cell at the left.
        source = cut(source, [(80,0),(360,0),(360,342),(35,342),(35,157),(80,128)])
    result = Image.new("RGBA", CELL)
    result.alpha_composite(source, (CONTACT[0]-feet_x, CONTACT[1]-feet_y))
    return result


if __name__ == "__main__":
    # 0 ready, 1 cast, 2 lean/work, 3..22 walk. Sixth column fits a single
    # upload on mobile GPUs while leaving a small transparent gutter per cell.
    frames = [still(0,161,327), still(2,102,318), still(3,145,318)]
    frames.extend(walk(i/STEPS) for i in range(STEPS))
    cell = (300, 264)
    sheet = Image.new("RGBA", (6*cell[0], 4*cell[1]))
    for i, frame in enumerate(frames):
        sheet.alpha_composite(frame.resize(cell, Image.Resampling.LANCZOS),
                              (i%6*cell[0], i//6*cell[1]))
    sheet.save(UNITS / "hogwarts-wizard.webp", quality=90, method=6, alpha_quality=100)
