"""Measure the reconstruction methods on synthetic images with a known clean background.

    .venv/bin/python scripts/evaluate_reconstruction.py [--no-lama]

For every background (flat, gradient, repeating stripes, fine noise, geometric lines, a
busy mix) the clean image is kept, text is drawn on a copy, the text mask is extracted
with the M4 extractor and every method fills it. Reported per method:

* MAE: mean absolute error (0..255, all channels) inside the filled mask vs the clean image
* NCC: zero-mean normalised correlation of the grey values inside the mask (1 = same
  structure and phase, which is what "pattern continuity" needs)
* edge MAE: MAE in the 3 px band just inside the mask edge (seam / boundary artefacts)
* outside: largest change of any pixel outside the expanded mask (must be 0)
* ms: latency of the whole pipeline step (provider call + compositing)

Synthetic data is easier than photographs and the text mask is accurate; the numbers show
relative behaviour and failure modes, not accuracy on real material.
"""

import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.processing.reconstruction import composite, crop, expand_mask, processing_region
from app.processing.text_mask import ExtractionParams, box_polygon, extract_text_mask
from app.providers.reconstruction import lama, opencv_inpaint
from app.providers.reconstruction.base import ReconstructionConfig
from app.providers.reconstruction.registry import ProviderStatus  # noqa: F401

WIDTH, HEIGHT = 420, 150
TEXT = "Sale 50% OFF"
rng = np.random.default_rng(11)


def flat():
    return np.full((HEIGHT, WIDTH, 3), (225, 215, 195), dtype=np.uint8)


def gradient():
    ramp = np.linspace(0, 1, WIDTH)[None, :, None] * np.ones((HEIGHT, 1, 1))
    low, high = np.array([40, 70, 170]), np.array([240, 180, 70])
    vertical = np.linspace(0.85, 1.0, HEIGHT)[:, None, None]
    return np.clip((low + (high - low) * ramp) * vertical, 0, 255).astype(np.uint8)


def stripes():
    image = np.full((HEIGHT, WIDTH, 3), (225, 225, 225), dtype=np.uint8)
    for x in range(0, WIDTH, 14):
        image[:, x : x + 7] = (150, 175, 225)
    return image


def noise():
    base = np.full((HEIGHT, WIDTH, 3), (170, 180, 150), dtype=np.float32)
    base += rng.normal(0, 14, (HEIGHT, WIDTH, 1))
    return np.clip(cv2.GaussianBlur(base, (0, 0), 0.8), 0, 255).astype(np.uint8)


def lines():
    image = np.full((HEIGHT, WIDTH, 3), (240, 240, 235), dtype=np.uint8)
    for x in range(10, WIDTH, 40):
        cv2.line(image, (x, 0), (x, HEIGHT), (60, 80, 140), 2)
    for y in range(20, HEIGHT, 40):
        cv2.line(image, (0, y), (WIDTH, y), (60, 80, 140), 2)
    cv2.line(image, (0, 0), (WIDTH, HEIGHT), (190, 60, 60), 3)
    return image


def busy():
    image = gradient().astype(np.float32)
    for _ in range(30):
        centre = (int(rng.integers(0, WIDTH)), int(rng.integers(0, HEIGHT)))
        cv2.circle(image, centre, int(rng.integers(6, 30)), [float(v) for v in rng.integers(40, 230, 3)], -1)
    image += rng.normal(0, 8, image.shape)
    return np.clip(image, 0, 255).astype(np.uint8)


BACKGROUNDS = {
    "flat": flat,
    "gradient": gradient,
    "stripes (repeating)": stripes,
    "fine noise": noise,
    "grid lines + diagonal": lines,
    "busy (blobs+noise)": busy,
}


def render(clean: np.ndarray):
    image = Image.fromarray(clean)
    font = ImageFont.load_default(size=56)
    ImageDraw.Draw(image).text((24, 40), TEXT, font=font, fill=(250, 250, 250), stroke_width=2, stroke_fill=(30, 30, 40))
    left, top, right, bottom = font.getbbox(TEXT)
    polygon = box_polygon(24 + left - 6, 40 + top - 6, right - left + 12, bottom - top + 12)
    return np.array(image), polygon


def methods(include_lama: bool):
    cv = opencv_inpaint.create_provider()
    items = [(m, cv, ReconstructionConfig(method=m)) for m in opencv_inpaint.METHODS]
    if include_lama:
        models_dir = Path("data/image-studio/models")
        if lama.provider_status(models_dir)[1]:
            items.append(("lama", lama.create_provider(models_dir), ReconstructionConfig(provider="lama", method="lama")))
        else:
            print("(LaMa model not present: skipped)")
    return items


def main() -> None:
    items = methods("--no-lama" not in sys.argv)
    header = f"{'background':<24}{'method':<15}{'MAE':>7}{'NCC':>7}{'edge':>7}{'outside':>8}{'ms':>7}"
    print(header)
    print("-" * len(header))
    totals: dict[str, list[tuple[float, float]]] = {name: [] for name, _, _ in items}
    for label, build in BACKGROUNDS.items():
        clean = build()
        with_text, polygon = render(clean)
        mask = extract_text_mask(with_text, polygon, ExtractionParams(method="color_distance", threshold=15.0)).mask
        for index, (name, provider, config) in enumerate(items):
            expanded = expand_mask(mask, config.mask_expand_px)
            region = processing_region(expanded, config.region_padding_px)
            assert region is not None
            started = time.perf_counter()
            output = provider.reconstruct(crop(with_text, region), crop(expanded, region), region, config)
            result = composite(with_text, output.image, expanded, region, config.feather_px)
            elapsed = (time.perf_counter() - started) * 1000
            inside = expanded > 0
            error = np.abs(result.astype(int) - clean.astype(int))
            mae = float(error[inside].mean())
            gray_r = cv2.cvtColor(result, cv2.COLOR_RGB2GRAY).astype(np.float32)[inside]
            gray_c = cv2.cvtColor(clean, cv2.COLOR_RGB2GRAY).astype(np.float32)[inside]
            gr, gc = gray_r - gray_r.mean(), gray_c - gray_c.mean()
            denominator = float(np.sqrt((gr**2).sum() * (gc**2).sum()))
            ncc = float((gr * gc).sum() / denominator) if denominator > 1e-6 else float("nan")
            band = inside & (cv2.erode(expanded, np.ones((7, 7), np.uint8)) == 0)
            edge = float(error[band].mean())
            outside = int(np.abs(result.astype(int) - with_text.astype(int))[~inside].max())
            totals[name].append((mae, ncc))
            print(f"{label if index == 0 else '':<24}{name:<15}{mae:>7.1f}{ncc:>7.2f}{edge:>7.1f}{outside:>8}{elapsed:>7.0f}")
    print()
    for name, values in totals.items():
        maes = [v[0] for v in values]
        nccs = [v[1] for v in values if not np.isnan(v[1])]
        print(f"mean MAE {name:<15}{sum(maes) / len(maes):>6.1f}   mean NCC {sum(nccs) / max(len(nccs), 1):>5.2f}")


if __name__ == "__main__":
    main()
