"""Rank locally available fonts by how well they reproduce the observed text pixels.

The result is a *ranking of candidates with scores*, never a font identification: fonts
that share an outline design (metric-compatible clones, renamed releases) score the same,
and the score says how similar the rendered glyph shapes are to the observed fill, not
which font the author used.

For every line the candidate is rendered at the size that gives the observed ink height,
letter spacing is solved from the observed ink width, and the render is compared with the
observed mask after aligning top-left corners (with a small shift search). A cheap pass
scores every font; the best ``refine`` fonts then get a bounded search over size
(+-4 %), letter spacing (+-0.5 px) and 1 px shifts. The comparison technique is a
replaceable strategy (see ``STRATEGIES``).
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np

from app.processing.fonts import FontRecord
from app.processing.text_rendering import NATIVE_SPACING_LIMIT, RenderError, load_font, render_ink

WORK_HEIGHT = 64  # observed lines taller than this are matched at this ink height
SIZE_STEPS = (0.96, 0.98, 0.99, 1.0, 1.01, 1.02, 1.04)
SPACING_STEPS = (-0.5, 0.0, 0.5)
SHIFTS = ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1))
MIN_SIZE, MAX_SIZE = 4.0, 600.0


@dataclass(frozen=True)
class LineObservation:
    mask: np.ndarray  # boolean, tight to the ink
    text: str


@dataclass
class Candidate:
    font: FontRecord
    score: float
    size_px: float  # em size in original-image pixels
    letter_spacing_px: float
    metrics: dict[str, Any] = field(default_factory=dict)


def _place(observed: np.ndarray, rendered: np.ndarray, shift: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    pad = 3
    height = max(observed.shape[0], rendered.shape[0]) + 2 * pad
    width = max(observed.shape[1], rendered.shape[1]) + 2 * pad
    a = np.zeros((height, width), dtype=bool)
    b = np.zeros((height, width), dtype=bool)
    a[pad : pad + observed.shape[0], pad : pad + observed.shape[1]] = observed
    top, left = pad + shift[1], pad + shift[0]
    b[top : top + rendered.shape[0], left : left + rendered.shape[1]] = rendered
    return a, b


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    union = int((a | b).sum())
    return float((a & b).sum()) / union if union else 0.0


def _boundary(mask: np.ndarray) -> np.ndarray:
    u8 = mask.astype(np.uint8)
    return (u8 - cv2.erode(u8, np.ones((3, 3), np.uint8))) > 0


def _edge(a: np.ndarray, b: np.ndarray) -> float:
    ba, bb = _boundary(a), _boundary(b)
    if not ba.any() or not bb.any():
        return 0.0
    kernel = np.ones((3, 3), np.uint8)
    near_b = cv2.dilate(bb.astype(np.uint8), kernel) > 0
    near_a = cv2.dilate(ba.astype(np.uint8), kernel) > 0
    return float((ba & near_b).sum() + (bb & near_a).sum()) / float(ba.sum() + bb.sum())


def _chamfer(a: np.ndarray, b: np.ndarray) -> float:
    ba, bb = _boundary(a), _boundary(b)
    if not ba.any() or not bb.any():
        return 0.0
    to_a = cv2.distanceTransform((~ba).astype(np.uint8), cv2.DIST_L2, 3)
    to_b = cv2.distanceTransform((~bb).astype(np.uint8), cv2.DIST_L2, 3)
    mean = (to_a[bb].mean() + to_b[ba].mean()) / 2
    return float(1.0 / (1.0 + mean / max(0.1 * a.shape[0], 1.0)))


STRATEGIES: dict[str, Callable[[np.ndarray, np.ndarray], float]] = {
    "iou": _iou,
    "edge": _edge,
    "chamfer": _chamfer,
    "combined": lambda a, b: 0.5 * _iou(a, b) + 0.5 * _edge(a, b),
}


def _aligned_score(
    observed: np.ndarray, rendered: np.ndarray | None, strategy: Callable, shifts=((0, 0),)
) -> float:
    if rendered is None:
        return 0.0
    return max(strategy(*_place(observed, rendered, shift)) for shift in shifts)


def _solved_spacing(observed: np.ndarray, rendered: np.ndarray, text: str, size: float) -> float:
    gaps = len(text) - 1
    if gaps <= 0:
        return 0.0
    spacing = (observed.shape[1] - rendered.shape[1]) / gaps
    return float(min(max(spacing, -0.3 * size), 0.8 * size))


def _work_observation(mask: np.ndarray) -> tuple[np.ndarray, float]:
    """The observed line at working resolution and the factor that was applied."""
    height = mask.shape[0]
    if height <= WORK_HEIGHT:
        return mask, 1.0
    factor = WORK_HEIGHT / height
    size = (max(1, round(mask.shape[1] * factor)), WORK_HEIGHT)
    small = cv2.resize(mask.astype(np.uint8) * 255, size, interpolation=cv2.INTER_AREA)
    return small > 127, factor


def _coarse(font: FontRecord, line: LineObservation, observed: np.ndarray, strategy: Callable) -> tuple[float, float, float] | None:
    """``(score, size, spacing)`` at the size that matches the ink height, or ``None``."""
    reference = render_ink(line.text, load_font(font.path, font.face_index, 64.0))
    if reference is None:
        return None
    size = 64.0 * observed.shape[0] / reference.shape[0]
    if not MIN_SIZE <= size <= MAX_SIZE:
        return None
    natural = render_ink(line.text, load_font(font.path, font.face_index, size))
    if natural is None:
        return None
    spacing = _solved_spacing(observed, natural, line.text, size)
    rendered = (
        natural
        if abs(spacing) < NATIVE_SPACING_LIMIT
        else render_ink(line.text, load_font(font.path, font.face_index, size), spacing)
    )
    return _aligned_score(observed, rendered, strategy), size, spacing


def _refine(font: FontRecord, line: LineObservation, observed: np.ndarray, size0: float, strategy: Callable) -> tuple[float, float, float]:
    best = (0.0, size0, 0.0)
    for scale in SIZE_STEPS:
        size = size0 * scale
        if not MIN_SIZE <= size <= MAX_SIZE:
            continue
        loaded = load_font(font.path, font.face_index, size)
        natural = render_ink(line.text, loaded)
        if natural is None:
            continue
        base = _solved_spacing(observed, natural, line.text, size)
        for delta in SPACING_STEPS:
            spacing = base + delta
            rendered = natural if abs(spacing) < NATIVE_SPACING_LIMIT else render_ink(line.text, loaded, spacing)
            score = _aligned_score(observed, rendered, strategy, SHIFTS)
            if score > best[0]:
                best = (score, size, spacing)
    return best


def match_fonts(
    lines: list[LineObservation],
    fonts: list[FontRecord],
    strategy: str = "iou",
    refine: int = 16,
) -> list[Candidate]:
    """Candidates sorted by score (best first). Fonts that cannot render a line are left
    out. ``size_px`` and ``letter_spacing_px`` are in the pixels of ``lines``' masks."""
    if strategy not in STRATEGIES:
        raise ValueError(f"Unknown strategy: {strategy}")
    compare = STRATEGIES[strategy]
    if not lines or any(not line.text.strip() for line in lines):
        raise ValueError("Every line needs text")
    work = [(_work_observation(line.mask), line) for line in lines]
    weights = np.array([float(line.mask.sum()) for line in lines])
    stage_one: list[tuple[float, FontRecord, list[float]]] = []
    for font in fonts:
        scores, sizes = [], []
        try:
            for ((observed, _), line) in work:
                result = _coarse(font, line, observed, compare)
                if result is None:
                    raise RenderError("unsupported")
                scores.append(result[0])
                sizes.append(result[1])
        except RenderError:
            continue
        stage_one.append((float(np.average(scores, weights=weights)), font, sizes))
    stage_one.sort(key=lambda item: -item[0])

    candidates: list[Candidate] = []
    for rank, (coarse_score, font, sizes) in enumerate(stage_one):
        if rank < refine:
            scores, final_sizes, spacings = [], [], []
            for ((observed, factor), line), size0 in zip(work, sizes, strict=True):
                score, size, spacing = _refine(font, line, observed, size0, compare)
                scores.append(score)
                final_sizes.append(size / factor)
                spacings.append(spacing / factor)
            candidates.append(
                Candidate(
                    font,
                    float(np.average(scores, weights=weights)),
                    float(np.average(final_sizes, weights=weights)),
                    float(np.average(spacings, weights=weights)),
                    {"coarse_score": round(coarse_score, 4), "refined": True, "strategy": strategy},
                )
            )
        else:
            factor = work[0][0][1]
            candidates.append(
                Candidate(
                    font,
                    coarse_score,
                    float(np.average(sizes, weights=weights)) / factor,
                    0.0,
                    {"coarse_score": round(coarse_score, 4), "refined": False, "strategy": strategy},
                )
            )
    candidates.sort(key=lambda c: -c.score)
    return candidates
