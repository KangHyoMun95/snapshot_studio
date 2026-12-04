"""Measure the text mask extraction methods on synthetic images with known ground truth.

    .venv/bin/python scripts/evaluate_text_masks.py

Each case renders text on a background, builds the exact text pixel mask from the same
drawing calls (fill, outline, shadow), runs every method on the region an OCR engine
would report (the text box, padded by a few pixels), and prints IoU / precision / recall.
Synthetic images are easier than photographs: numbers show relative behaviour and the
failure modes, not accuracy on real material.
"""

import math
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.processing.text_mask import (
    METHODS,
    ExtractionParams,
    RefineParams,
    extract_text_mask,
    rotated_box_polygon,
    box_polygon,
)

WIDTH, HEIGHT = 420, 120
TEXT = "Sale 50% OFF"
rng = np.random.default_rng(7)


def font(size: int = 52):
    return ImageFont.load_default(size=size)


def solid(colour):
    return np.full((HEIGHT, WIDTH, 3), colour, dtype=np.uint8)


def gradient():
    ramp = np.linspace(0, 1, WIDTH)[None, :, None]
    left, right = np.array([30, 60, 160]), np.array([240, 200, 80])
    return np.broadcast_to(left + (right - left) * ramp, (HEIGHT, WIDTH, 3)).astype(np.uint8).copy()


def noisy(colour, sigma):
    base = solid(colour).astype(np.float32) + rng.normal(0, sigma, (HEIGHT, WIDTH, 1))
    return np.clip(base, 0, 255).astype(np.uint8)


def stripes():
    image = solid((220, 220, 220))
    for x in range(0, WIDTH, 16):
        image[:, x : x + 8] = (170, 190, 230)
    return image


def render(background, fill, *, stroke=0, stroke_fill=None, shadow=None, colours=None, angle=0.0):
    """Return (image, ground truth mask, region polygon)."""
    f = font()
    origin = (24, 24)
    layers = []  # (L mask, rgb colour image) painted in order

    def layer_for(offset, stroke_width):
        layer = Image.new("L", (WIDTH, HEIGHT), 0)
        ImageDraw.Draw(layer).text(
            (origin[0] + offset[0], origin[1] + offset[1]),
            TEXT, font=f, fill=255, stroke_width=stroke_width,
        )
        return layer

    canvas = Image.fromarray(background)
    truth = Image.new("L", (WIDTH, HEIGHT), 0)
    if shadow:
        shade = layer_for(shadow["offset"], stroke)
        canvas.paste(Image.new("RGB", canvas.size, shadow["colour"]), mask=shade)
        truth.paste(255, mask=shade.point(lambda v: 255 if v > 127 else 0))
    if stroke:
        outline = layer_for((0, 0), stroke)
        canvas.paste(Image.new("RGB", canvas.size, stroke_fill), mask=outline)
        truth.paste(255, mask=outline.point(lambda v: 255 if v > 127 else 0))
    body = layer_for((0, 0), 0)
    if colours:
        # one colour per third of the text width
        tinted = Image.new("RGB", canvas.size, fill)
        draw = ImageDraw.Draw(tinted)
        x0, x1 = origin[0], origin[0] + f.getlength(TEXT)
        for index, colour in enumerate(colours):
            band = (x0 + (x1 - x0) * index / len(colours), 0, x0 + (x1 - x0) * (index + 1) / len(colours), HEIGHT)
            draw.rectangle(band, fill=colour)
        canvas.paste(tinted, mask=body)
    else:
        canvas.paste(Image.new("RGB", canvas.size, fill), mask=body)
    truth.paste(255, mask=body.point(lambda v: 255 if v > 127 else 0))

    left, top, right, bottom = f.getbbox(TEXT)
    extra = max(stroke, 0) + (max(abs(v) for v in shadow["offset"]) if shadow else 0)
    box = (origin[0] + left - extra, origin[1] + top - extra, origin[0] + right + extra, origin[1] + bottom + extra)
    if angle:
        centre = (WIDTH / 2, HEIGHT / 2)
        canvas = canvas.rotate(-angle, center=centre, resample=Image.BICUBIC, fillcolor=tuple(int(v) for v in background[0, 0]))
        truth = truth.rotate(-angle, center=centre, resample=Image.BILINEAR)
        cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        rad = math.radians(angle)
        rx = centre[0] + (cx - centre[0]) * math.cos(rad) - (cy - centre[1]) * math.sin(rad)
        ry = centre[1] + (cx - centre[0]) * math.sin(rad) + (cy - centre[1]) * math.cos(rad)
        polygon = rotated_box_polygon(rx, ry, box[2] - box[0], box[3] - box[1], angle)
    else:
        polygon = box_polygon(box[0], box[1], box[2] - box[0], box[3] - box[1])
    return np.array(canvas), np.array(truth) > 127, polygon


CASES = {
    "dark text, plain light": lambda: render(solid((235, 235, 225)), (30, 30, 40)),
    "light text, plain dark": lambda: render(solid((25, 40, 70)), (250, 250, 250)),
    "white text, gradient": lambda: render(gradient(), (255, 255, 255)),
    "dark text, noisy (sigma 12)": lambda: render(noisy((190, 200, 170), 12), (30, 40, 30)),
    "low contrast (dE ~14)": lambda: render(solid((200, 200, 200)), (160, 160, 160)),
    "outline + shadow": lambda: render(
        solid((40, 90, 170)), (255, 220, 40), stroke=3, stroke_fill=(20, 20, 20),
        shadow={"offset": (5, 5), "colour": (15, 30, 70)},
    ),
    "multicolour letters": lambda: render(
        solid((245, 245, 245)), (0, 0, 0), colours=[(200, 30, 30), (30, 150, 40), (30, 60, 200)]
    ),
    "rotated 12 deg": lambda: render(solid((235, 235, 225)), (30, 30, 40), angle=12.0),
    "dark text, stripes": lambda: render(stripes(), (40, 40, 60)),
}


def scores(mask, truth):
    selected = mask > 0
    inter = int((selected & truth).sum())
    union = int((selected | truth).sum())
    iou = inter / union if union else 1.0
    precision = inter / max(int(selected.sum()), 1)
    recall = inter / max(int(truth.sum()), 1)
    return iou, precision, recall


def main() -> None:
    header = f"{'case':<28}{'method':<20}{'IoU':>6}{'prec':>7}{'recall':>8}{'ms':>7}  note"
    print(header)
    print("-" * len(header))
    totals: dict[str, list[float]] = {name: [] for name in (*METHODS, "box")}
    for name, build in CASES.items():
        image, truth, polygon = build()
        box = np.zeros(truth.shape, dtype=np.uint8)
        xs = [p[0] for p in polygon]
        ys = [p[1] for p in polygon]
        box[max(int(min(ys)), 0) : math.ceil(max(ys)), max(int(min(xs)), 0) : math.ceil(max(xs))] = 255
        iou, precision, recall = scores(box, truth)
        totals["box"].append(iou)
        print(f"{name:<28}{'(whole box)':<20}{iou:>6.2f}{precision:>7.2f}{recall:>8.2f}")
        for method in METHODS:
            params = ExtractionParams(method=method, refine=RefineParams())
            started = time.perf_counter()
            result = extract_text_mask(image, polygon, params)
            elapsed = (time.perf_counter() - started) * 1000
            iou, precision, recall = scores(result.mask, truth)
            totals[method].append(iou)
            note = ",".join(result.info["warnings"])
            print(f"{'':<28}{method:<20}{iou:>6.2f}{precision:>7.2f}{recall:>8.2f}{elapsed:>7.1f}  {note}")
    print()
    print("Outline + shadow with a fixed, lower threshold (included in the mask on purpose):")
    image, truth, polygon = CASES["outline + shadow"]()
    for method in ("color_distance", "local_contrast"):
        for threshold in (15.0, 20.0):
            result = extract_text_mask(image, polygon, ExtractionParams(method=method, threshold=threshold))
            iou, precision, recall = scores(result.mask, truth)
            print(f"  {method:<16} threshold {threshold:>4}: IoU {iou:.2f} prec {precision:.2f} recall {recall:.2f}")
    print()
    for method, values in totals.items():
        print(f"mean IoU {method:<18}{sum(values) / len(values):.3f}")


if __name__ == "__main__":
    main()
