"""Bake four planted field surfaces from the countryside's existing loam scan."""
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
TERRAIN = ROOT / "assets" / "terrain"
W, H = 480, 368
DENSITY = 4


def noise(rng, w, h):
    pixels = rng.integers(0, 256, (h, w), dtype=np.uint8)
    return np.asarray(Image.fromarray(pixels).resize((W, H), Image.Resampling.BICUBIC)) / 255 - 0.5


def surface(scan, variant):
    rng = np.random.default_rng(1703 + variant)
    yy, xx = np.mgrid[0:H, 0:W]
    x = (xx - W / 2) / DENSITY
    y = (yy - H / 2) / DENSITY
    broad = noise(rng, 16, 14)
    clods = noise(rng, 90, 65)
    fine = rng.uniform(-0.5, 0.5, (H, W))
    perimeter = ((abs(x) / 49.7) ** 4 + (abs(y) / 36.5) ** 4) ** 0.25
    # The headland feathers directly into the live grass. Scattered clods
    # interrupt the boundary instead of leaving a continuous cardboard rim.
    edge = (1 - perimeter) * 36.5 + 2.6 * broad + 2.2 * clods + 1.1 * fine
    alpha = np.clip((edge + 4.0) / 9.1, 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    row_y = y - (0.11 if variant % 2 else -0.13) * x - 1.15 * np.sin(x * 0.035 + variant * 1.37)
    row_y += 0.65 * broad + 0.27 * clods
    phase = (row_y / 8.5 + 0.5) % 1 - 0.5
    ridge = np.exp(-((phase * 8.5 - 0.4) / 2.00) ** 2)
    gully = np.exp(-((phase * 8.5 + 3.0) / 1.32) ** 2)
    end = np.clip((edge - 3.25 + broad * 2) / 3.8, 0, 1)
    ridge *= end
    gully *= end
    slope = np.gradient(ridge * 1.26 - gully * 0.48, axis=0) * DENSITY
    t = scan[(yy + 131 * variant) % scan.shape[0], (xx + 179 * variant) % scan.shape[1]]
    lum = t @ [0.30, 0.53, 0.17]
    # Larger stones stay in the natural scan. Directional rows pick up a warm
    # face and a muted cool trough; their frequency matches the plant roots.
    value = 0.50 * (lum - 54) + 9 * broad + 7 * clods + 4 * fine
    value += 11 * ridge - 13 * gully - 17 * slope
    value += 7 * (1 - end)
    rgb = value[:, :, None] + np.array([89, 73, 49]) + (t - lum[:, :, None]) * 0.20
    return Image.fromarray(np.dstack((np.clip(rgb, 0, 255), alpha * 246)).round().astype(np.uint8))


if __name__ == "__main__":
    earth = np.asarray(Image.open(TERRAIN / "country-soil.jpg").convert("RGB"), dtype=float)
    atlas = Image.new("RGBA", (W * 2, H * 2))
    for index in range(4):
        atlas.alpha_composite(surface(earth, index), ((index % 2) * W, (index // 2) * H))
    atlas.save(TERRAIN / "field-furrows.webp", quality=93, method=6, alpha_quality=100)
