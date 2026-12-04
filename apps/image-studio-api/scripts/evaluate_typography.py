"""Measure how well the font matching strategies find a known font among the fonts
installed on this machine.

    .venv/bin/python scripts/evaluate_typography.py [--fonts N]

For N fonts of different families (spread over the installed ones, deterministic), a word
is rendered white-on-dark at a random size, the text mask is taken from the pixels (clean)
or extracted with the M4 extractor from a noisy background (noisy), and every strategy
ranks all installed fonts that cover the text. Reported: how often the true font is first
("top-1"), within the first five ("top-5"), and how often the first candidate is
*equivalent* (scores within 0.01 of the true font, i.e. the data cannot tell them apart,
typical for metric-compatible clones). Numbers depend on the installed fonts and show
relative behaviour of the strategies, not accuracy on real photographs.
"""

import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.processing.font_matching import STRATEGIES, LineObservation, match_fonts
from app.processing.fonts import SYSTEM_FONT_DIRS, discover_fonts
from app.processing.text_mask import ExtractionParams, box_polygon, extract_text_mask

TEXT = "Hamburgefonts"
rng = np.random.default_rng(5)


def tight(mask: np.ndarray) -> np.ndarray:
    rows, columns = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    return mask[rows[0] : rows[-1] + 1, columns[0] : columns[-1] + 1]


def observations(font, size: int, noisy: bool):
    loaded = ImageFont.truetype(str(font.path), size, index=font.face_index)
    width, height = int(loaded.getlength(TEXT)) + 80, size * 2 + 40
    layer = Image.new("L", (width, height), 0)
    ImageDraw.Draw(layer).text((40, 20), TEXT, font=loaded, fill=255)
    clean = np.array(layer) > 127
    if not noisy:
        return tight(clean)
    background = rng.normal(70, 10, (height, width, 1)) * np.ones((1, 1, 3))
    image = np.array(Image.composite(Image.new("RGB", layer.size, (235, 235, 235)), Image.fromarray(np.clip(background, 0, 255).astype(np.uint8)), layer))
    mask = extract_text_mask(image, box_polygon(10, 5, width - 20, height - 10), ExtractionParams()).mask > 0
    return tight(mask) if mask.any() else None


def main() -> None:
    count = int(sys.argv[sys.argv.index("--fonts") + 1]) if "--fonts" in sys.argv else 12
    fonts = [f for f in discover_fonts([(Path(d), "system") for d in SYSTEM_FONT_DIRS])]
    candidates = [f for f in fonts if f.supports(TEXT)]
    by_family: dict[str, object] = {}
    for font in candidates:
        by_family.setdefault(font.family, font)
    families = sorted(by_family)
    chosen = [by_family[families[int(i)]] for i in np.linspace(0, len(families) - 1, count)]
    print(f"{len(candidates)} installed faces cover the text; {len(chosen)} are used as ground truth\n")
    header = f"{'mask':<7}{'strategy':<10}{'top-1':>7}{'top-5':>7}{'equiv-1':>9}{'s/query':>9}"
    print(header)
    print("-" * len(header))
    for noisy in (False, True):
        sizes = [int(s) for s in rng.integers(36, 90, len(chosen))]
        queries = [(f, s, observations(f, s, noisy)) for f, s in zip(chosen, sizes)]
        queries = [q for q in queries if q[2] is not None]
        for name in STRATEGIES:
            top1 = top5 = equivalent = 0
            started = time.perf_counter()
            for font, size, observed in queries:
                ranked = match_fonts([LineObservation(observed, TEXT)], candidates, name)
                ids = [c.font.id for c in ranked]
                if font.id not in ids:
                    continue
                position = ids.index(font.id)
                top1 += position == 0
                top5 += position < 5
                equivalent += ranked[0].score - ranked[position].score < 0.01
            elapsed = (time.perf_counter() - started) / len(queries)
            n = len(queries)
            print(f"{'noisy' if noisy else 'clean':<7}{name:<10}{top1 / n:>7.0%}{top5 / n:>7.0%}{equivalent / n:>9.0%}{elapsed:>9.1f}")


if __name__ == "__main__":
    main()
