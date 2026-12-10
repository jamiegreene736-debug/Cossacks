"""Bake the English civilians' painted limbs into registered walking poses.

All landmarks are in the original 384 x 448 studies. Both boots follow the
same ground track half a cycle apart. Solve the bent knee before attaching
the breeches, stocking and shoe, then layer the coat or apron over the hips.
"""
from math import cos, hypot, pi, sin, sqrt
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

UNITS = Path(__file__).resolve().parents[1] / 'assets' / 'units'
CELL = (112, 152)
STEPS = 12
BICUBIC = Image.Resampling.BICUBIC


def study(name, column=0, row=0):
    image = Image.open(UNITS / f'english-{name}.webp').convert('RGBA')
    left, top = column * 384, row * 448
    return image.crop((left, top, left + 384, top + 448))


def piece(image, vertices):
    mask = Image.new('L', image.size)
    ImageDraw.Draw(mask).polygon(vertices, 255)
    part = image.copy()
    part.putalpha(ImageChops.multiply(mask, image.getchannel('A')))
    return part


def attach(canvas, part, start, end, target, tip):
    """Rotate and scale a painted part between its two attachment points."""
    sx, sy = start
    dx, dy = end[0] - sx, end[1] - sy
    tx, ty = target
    ux, uy = tip[0] - tx, tip[1] - ty
    length2 = ux * ux + uy * uy
    a = (dx * ux + dy * uy) / length2
    b = (dx * uy - dy * ux) / length2
    transform = (a, b, sx - a * tx - b * ty, -b, a, sy + b * tx - a * ty)
    canvas.alpha_composite(part.transform(canvas.size, Image.Transform.AFFINE, transform, BICUBIC))


def swing(canvas, part, pivot, angle, dx=0, dy=0):
    x, y = pivot
    attach(canvas, part, pivot, (x + 1, y), (x + dx, y + dy),
           (x + dx + cos(angle), y + dy + sin(angle)))


loaded = [study('villager-carry', row=i) for i in range(2)]
thigh = piece(loaded[0], [(192,231),(217,226),(238,217),(268,252),(286,297),
                           (283,324),(272,333),(247,333),(239,316),(242,307),(198,268)])
shin = piece(loaded[0], [(239,317),(282,317),(277,344),(267,385),(270,397),
                          (239,398),(239,375)])
shoe = piece(loaded[0], [(238,380),(264,380),(276,396),(294,404),(310,411),
                          (310,433),(233,433),(234,402)])
leg_parts = (thigh, shin, shoe)
far_parts = tuple(ImageEnhance.Brightness(p).enhance(.76) for p in leg_parts)


def leg(canvas, hip, phase, ground, scale, reach, far, lift):
    # A planted sole travels backwards linearly in body space. The swing foot
    # eases forward and clears the ground before the next heel strike.
    if phase < .5:
        x = reach * (1 - 4 * phase)
        height = 0
        roll = -.09 * max(0, 1 - phase * 12) + .22 * max(0, (phase - .36) / .14)
    else:
        t = (phase - .5) * 2
        x = reach * (-1 + 2 * t - 2 * sin(2 * pi * t) / pi)
        height = lift * sin(pi * t)
        roll = .22 * (1 - t) - .09 * t + .24 * sin(2 * pi * t)
    # Rotate around the toe on push-off and around the heel on landing.
    ankle = (hip[0] + x, ground - height - scale * (28 + max(0, 36 * sin(roll))))
    dx, dy = ankle[0] - hip[0], ankle[1] - hip[1]
    distance = hypot(dx, dy)
    bend = sqrt(max(0, (scale * 88) ** 2 - (distance * .5) ** 2))
    knee = (hip[0] + dx / 2 + bend * dy / distance,
            hip[1] + dy / 2 - bend * dx / distance)
    upper, lower, boot = far_parts if far else leg_parts
    attach(canvas, upper, (212,236), (262,319), hip, knee)
    attach(canvas, lower, (262,319), (254,394), knee, ankle)
    attach(canvas, boot, (254,394), (294,394), ankle,
           (ankle[0] + 40 * scale * cos(roll), ankle[1] + 40 * scale * sin(roll)))


man = study('villager', 1)
woman = study('woman-villager', 1)
male_body = piece(man, [(149,56),(251,56),(235,146),(233,171),(228,207),
                        (228,238),(215,250),(166,233),(162,199),(155,165),(147,142)])
male_sleeve = piece(man, [(166,132),(177,132),(193,149),(193,165),(169,189),
                          (161,217),(151,244),(144,253),(134,256),(126,248),
                          (128,230),(131,207),(139,174),(149,148)])
axe = piece(man, [(113,217),(127,222),(144,236),(178,265),(212,292),
                  (216,300),(203,319),(190,332),(177,319),(197,300),(141,251),(109,232)])
male_far = piece(man, [(231,148),(249,174),(276,218),(275,236),(252,235),
                       (249,213),(233,204),(228,193)])
female_body = piece(woman, [(161,55),(249,55),(239,141),(241,180),(233,210),
                            (236,242),(158,242),(160,190),(154,160),(153,142)])
female_far = piece(woman, [(231,147),(244,154),(258,197),(288,231),(290,260),
                           (265,259),(268,236),(243,215),(236,211),(228,193)])
female_sleeve = piece(woman, [(159,130),(178,129),(188,143),(185,167),(165,194),
                              (158,217),(152,254),(149,268),(142,278),(129,272),
                              (128,259),(132,241),(130,220),(129,200),(139,161)])
mallet = piece(woman, [(112,237),(125,239),(145,263),(164,289),(173,283),
                       (190,294),(164,326),(148,317),(150,303),(157,297),(114,248)])
skirt = piece(woman, [(159,213),(178,209),(207,211),(230,207),(237,228),(275,378),
                      (261,383),(238,390),(200,395),(168,395),(161,390),(130,383),
                      (117,375),(97,353),(94,343),(126,286),(142,257)])
# Repair the small section of skirt originally covered by the lowered mallet.
patch = skirt.crop((186,285,226,349)).resize((45,68))
patch_mask = Image.new('L', patch.size)
ImageDraw.Draw(patch_mask).polygon([(0,0),(12,0),(20,10),(30,4),(44,17),
                                     (21,56),(2,49),(4,26)],255)
skirt.paste(patch,(145,275),patch_mask.filter(ImageFilter.GaussianBlur(2)))
loaded_bodies = [piece(im, [(0,0),(384,0),(384,210),(256,217),(245,245),
                              (234,236),(222,254),(158,228),(145,217),(0,216)]) for im in loaded]


cargo = [piece(im, [(60,48),(197,0),(249,0),(251,53),(231,93),
                     (206,107),(189,147),(162,178),(64,206)]) for im in loaded]
strap_arm = piece(loaded[0], [(223,106),(245,99),(249,116),(245,145),
                              (266,132),(277,138),(273,157),(253,175),
                              (217,199),(194,199),(176,187),(180,155),(196,126)])


def make_pose(row, step):
    phase = step / STEPS
    wave = cos(phase * 2 * pi)
    heavy = row >= 2
    female = row in (1,4,5)
    ground = 421 if heavy or female else 388
    centre = 203 if heavy and not female else 185
    ratio = .091 if female else .084 if heavy else .099
    rise = (2 if heavy else 3.8) * cos(4 * pi * phase - .8)
    hip_y = (239 if heavy or female else 232) + rise
    canvas = Image.new('RGBA', (384,448))
    scale = 1 if heavy or female else .86
    for far in [True, False]:
        foot_phase = (phase + (.5 if far else 0)) % 1
        leg(canvas, (centre + (-7 if far else 6), hip_y), foot_phase,
            ground - (5 if far else 0), scale, (6.1 if heavy else 7.25) / ratio,
            far, 20 if heavy else 28)
    if female:
        # The full skirt covers the breeches; only the stockings and shoes
        # below the hem can appear outside its silhouette.
        canvas.paste((0,0,0,0), (0,0,384,352))
    if heavy and not female:
        swing(canvas, loaded_bodies[row-2], (204,238), .012 * wave, dy=rise)
    else:
        shoulder = (173,144)
        angle = -.25 + .30 * wave  # tool hand counter-swings the near boot
        if female and heavy:
            attach(canvas, cargo[row-4], (238,88),(238,188),
                   (171,140+rise),(171,224+rise))
        far_arm = female_far if female else male_far
        swing(canvas, far_arm, (231,153), .17 - .24 * wave, dy=rise)
        swing(canvas, female_body if female else male_body, shoulder, .013 * wave, dy=rise)
        if female:
            # Pivot the heavy cloth at the belt. The hem lags behind the knee.
            # Open the lower skirt on a long stride, narrow it as the boots pass.
            cloth = Image.new('RGBA', canvas.size)
            for y in range(207,396):
                depth = (y - 207) / 189
                width = 1 + depth * (.43 * abs(wave) - .12)
                sway = 6 * depth * sin(phase * 2*pi - .55)
                band = skirt.crop((90,y,278,y+1)).resize((round(188*width),1), BICUBIC)
                cloth.paste(band,(round(185 - 95*width + sway),y))
            swing(canvas, cloth, (194,213), 0, dy=rise)
        if female and heavy:
            attach(canvas, strap_arm, (230,112),(230,212),
                   (171,137+rise),(171,225+rise))
        else:
            swing(canvas, mallet if female else axe, shoulder, angle, dy=rise)
            swing(canvas, female_sleeve if female else male_sleeve, shoulder, angle, dy=rise)
    # One registration and scale for every frame, including the contact poses.
    zoom = ratio * 4
    transform = (1/zoom,0,centre-CELL[0]/(2*zoom),0,1/zoom,ground-144/zoom)
    cell = canvas.transform(CELL, Image.Transform.AFFINE, transform, BICUBIC)
    return cell.filter(ImageFilter.UnsharpMask(radius=.75, percent=45, threshold=4))


if __name__ == '__main__':
    sheet = Image.new('RGBA', (CELL[0]*STEPS, CELL[1]*6))
    for row in range(6):
        for step in range(STEPS):
            sheet.paste(make_pose(row, step), (CELL[0]*step, CELL[1]*row))
    sheet.save(UNITS / 'english-villager-walk.webp', quality=90, method=6)
