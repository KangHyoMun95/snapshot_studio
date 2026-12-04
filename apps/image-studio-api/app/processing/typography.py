"""Measure visual typography properties from an image crop and a text mask.

Everything here is *measurement or estimation from pixels*, never font identification (see
``font_matching``). All inputs and outputs are pixels of the crop (origin top-left) unless
stated; the service converts to original-image coordinates.

Method summary (limits in docs/decisions/0007-typography-analysis.md):

* **Fill colour**: median Lab colour of the mask's interior (pixels at least 1-1.5 px away
  from the mask edge), so anti-aliased edge pixels, which blend with the background, do not
  contaminate it.
* **Outline vs shadow vs multicolour**: k-means (k = 2) on the interior pixels. A second
  cluster that sits close to the mask edge and wraps the fill on all four sides is an
  outline (its width is area / perimeter); one-sided is a shadow; one spread over the fill
  is a second text colour. A shadow outside the mask is looked for in a ring around it.
* **Rotation**: principal axis of the mask, refined by maximising the sharpness of the row
  projection around it.
* **Lines, baselines, alignment, line spacing**: row projection of the de-rotated mask.
"""

import math
from dataclasses import dataclass, field

import cv2
import numpy as np

from app.domain.segmentation import SELECTED


def rgb_hex(rgb: tuple[int, int, int] | np.ndarray) -> str:
    r, g, b = (int(round(float(v))) for v in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def _lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb.astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)


def _median_rgb(rgb: np.ndarray, selection: np.ndarray) -> tuple[int, int, int]:
    values = np.median(rgb[selection], axis=0)
    return int(round(values[0])), int(round(values[1])), int(round(values[2]))


# --- rotation and lines ----------------------------------------------------------------


def principal_angle(mask: np.ndarray) -> tuple[float, float]:
    """Direction of the mask's long axis in degrees ``(-90, 90]`` (positive = clockwise on
    screen) and its elongation (ratio of the principal standard deviations, >= 1)."""
    ys, xs = np.nonzero(mask)
    if xs.size < 8:
        return 0.0, 1.0
    coords = np.stack([xs - xs.mean(), ys - ys.mean()]).astype(np.float64)
    values, vectors = np.linalg.eigh(np.cov(coords))
    major = vectors[:, 1]
    angle = math.degrees(math.atan2(major[1], major[0]))
    if angle > 90:
        angle -= 180
    elif angle <= -90:
        angle += 180
    return angle, float(math.sqrt(max(values[1], 1e-9) / max(values[0], 1e-9)))


def rotate_image(
    image: np.ndarray, angle_degrees: float, interpolation: int = cv2.INTER_NEAREST
) -> tuple[np.ndarray, np.ndarray]:
    """Rotate by ``angle_degrees`` clockwise on screen about the centre, enlarging the
    canvas so nothing is cut. Returns the image and the 2x3 forward matrix."""
    height, width = image.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2, height / 2), -angle_degrees, 1.0)
    cos, sin = abs(matrix[0, 0]), abs(matrix[0, 1])
    new_w, new_h = int(height * sin + width * cos), int(height * cos + width * sin)
    matrix[0, 2] += new_w / 2 - width / 2
    matrix[1, 2] += new_h / 2 - height / 2
    rotated = cv2.warpAffine(image, matrix, (new_w, new_h), flags=interpolation)
    return rotated, matrix


def _sharpness(mask: np.ndarray, angle: float) -> float:
    rotated, _ = rotate_image(mask, -angle)
    profile = rotated.sum(axis=1, dtype=np.float64)
    return float((profile**2).sum())


def estimate_rotation(mask: np.ndarray, hint: float | None = None) -> float:
    """Rotation (degrees, clockwise on screen) that makes the text rows sharpest.

    Searches ``hint +- 10`` degrees (a detected region's rotation) or the whole
    ``+-45`` range without one, in 1 degree steps, then refines to 0.25 degrees.
    """
    centre, span = (hint, 10.0) if hint is not None else (0.0, 45.0)
    coarse = [centre + step for step in np.arange(-span, span + 1e-9, 1.0)]
    best = max(coarse, key=lambda angle: _sharpness(mask, angle))
    fine = [best + step for step in np.arange(-1.0, 1.0 + 1e-9, 0.25)]
    return float(max(fine, key=lambda angle: _sharpness(mask, angle)))


@dataclass(frozen=True)
class Line:
    x0: int
    x1: int  # exclusive
    y0: int
    y1: int  # exclusive
    baseline: float  # y of the baseline in the de-rotated frame


def detect_lines(mask: np.ndarray) -> list[Line]:
    """Text lines of a horizontal (de-rotated) boolean/0-255 mask, top to bottom."""
    binary = mask > 0
    profile = binary.sum(axis=1)
    if profile.max() == 0:
        return []
    active = profile >= max(1, 0.01 * profile.max())
    runs: list[list[int]] = []
    start = None
    for y, flag in enumerate(active):
        if flag and start is None:
            start = y
        elif not flag and start is not None:
            runs.append([start, y])
            start = None
    if start is not None:
        runs.append([start, len(active)])
    # merge runs separated by a gap far smaller than a line (i-dots, stacked diacritics)
    tallest = max(y1 - y0 for y0, y1 in runs)
    merged: list[list[int]] = [runs[0]]
    for y0, y1 in runs[1:]:
        if y0 - merged[-1][1] < 0.2 * tallest:
            merged[-1][1] = y1
        else:
            merged.append([y0, y1])
    lines: list[Line] = []
    for y0, y1 in merged:
        band = binary[y0:y1]
        columns = np.flatnonzero(band.any(axis=0))
        rows = band.sum(axis=1)
        # The baseline is the lowest row that still carries a good share of the ink; the
        # thin strokes of descenders (g, y, p) fall below it.
        strong = np.flatnonzero(rows >= 0.35 * rows.max())
        baseline = y0 + float(strong[-1]) + 1.0
        lines.append(Line(int(columns[0]), int(columns[-1]) + 1, y0, y1, baseline))
    return lines


def estimate_alignment(lines: list[Line]) -> tuple[str | None, float | None]:
    """``left`` / ``center`` / ``right`` from how line edges line up; ``(None, None)`` for a
    single line, where alignment cannot be observed."""
    if len(lines) < 2:
        return None, None
    lefts = np.array([line.x0 for line in lines], dtype=float)
    rights = np.array([line.x1 for line in lines], dtype=float)
    centres = (lefts + rights) / 2
    spreads = {"left": lefts.std(), "right": rights.std(), "center": centres.std()}
    best = min(spreads, key=lambda key: spreads[key])
    width = float((rights - lefts).max())
    runner_up = sorted(spreads.values())[1]
    confidence = float(min(1.0, (runner_up - spreads[best]) / max(0.05 * width, 1.0)))
    return best, round(confidence, 2)


# --- colours ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ColourAnalysis:
    fill_rgb: tuple[int, int, int]
    palette: list[tuple[tuple[int, int, int], float]]  # (colour, share of interior pixels)
    stroke_rgb: tuple[int, int, int] | None = None
    stroke_width_px: float | None = None
    stroke_confidence: float | None = None
    shadow: "ShadowAnalysis | None" = None
    fill_mask: np.ndarray | None = None  # mask pixels that belong to the fill colour
    background_rgb: tuple[int, int, int] | None = None
    notes: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ShadowAnalysis:
    rgb: tuple[int, int, int]
    dx: float
    dy: float
    blur_px: float
    confidence: float


def _perimeter(mask: np.ndarray) -> float:
    contours, _ = cv2.findContours((mask > 0).astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    return float(sum(cv2.arcLength(c, True) for c in contours))


def _kmeans(values: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
    cv2.setRNGSeed(7)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5)
    _, labels, centres = cv2.kmeans(values.astype(np.float32), k, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
    return labels.ravel(), centres


def analyze_colours(crop_rgb: np.ndarray, mask: np.ndarray) -> ColourAnalysis:
    """Colours and outline / shadow of the text under ``mask`` (0/255, crop sized)."""
    binary = (mask == SELECTED).astype(np.uint8)
    if not binary.any():
        raise ValueError("The mask is empty")
    lab = _lab(crop_rgb)
    depth = cv2.distanceTransform(binary, cv2.DIST_L2, 3)
    notes: list[str] = []
    threshold = 1.5 if np.percentile(depth[binary > 0], 90) >= 3 else 1.0
    core = depth >= threshold
    if core.sum() < 12:
        core = binary > 0
        notes.append("thin_strokes_edge_pixels_used")

    background = _background_colour(crop_rgb, binary)
    core_lab = lab[core]
    fill_all = _median_rgb(crop_rgb, core)
    palette = [(fill_all, 1.0)]
    stroke = None
    width = None
    stroke_confidence = None
    shadow = None
    fill_mask = binary * SELECTED

    if core_lab.shape[0] >= 40:
        labels, centres = _kmeans(core_lab, 2)
        shares = np.bincount(labels, minlength=2) / labels.size
        separation = float(np.linalg.norm(centres[0] - centres[1]))
        if separation >= 22 and shares.min() >= 0.08:
            coords = np.argwhere(core)
            cluster_depth = [float(depth[core][labels == i].mean()) for i in (0, 1)]
            cluster_rgb = []
            for index in (0, 1):
                selection = np.zeros_like(binary, dtype=bool)
                selection[tuple(coords[labels == index].T)] = True
                cluster_rgb.append((_median_rgb(crop_rgb, selection), selection))
            fill_index = int(np.argmax(cluster_depth))
            outline_index = 1 - fill_index
            palette = sorted(
                [(cluster_rgb[i][0], float(shares[i])) for i in (0, 1)], key=lambda p: -p[1]
            )
            fill_rgb, fill_sel = cluster_rgb[fill_index]
            outline_rgb, outline_sel = cluster_rgb[outline_index]
            near_edge = cluster_depth[outline_index] <= 0.95 * cluster_depth[fill_index]
            if near_edge and _touches(outline_sel, fill_sel):
                kind, offset = _classify_secondary(fill_sel, outline_sel)
                nearest = _nearest_assignment(lab, binary, centres, fill_index)
                if kind == "stroke":
                    stroke = outline_rgb
                    area = float((nearest == outline_index).sum())
                    width = round(area / max(_perimeter(binary), 1.0), 2)
                    stroke_confidence = round(min(1.0, separation / 60) * min(1.0, shares[outline_index] / 0.2), 2)
                    fill_mask = np.where(nearest == fill_index, SELECTED, 0).astype(np.uint8)
                else:
                    shadow = _shadow_from_cluster(crop_rgb, binary, nearest == outline_index, nearest == fill_index, outline_rgb, separation)
                    fill_mask = np.where(nearest == fill_index, SELECTED, 0).astype(np.uint8)
                fill_all = fill_rgb
            else:
                fill_all = palette[0][0]  # two text colours (e.g. multicolour letters)
                notes.append("multiple_fill_colours")
    if shadow is None and stroke is None:
        shadow = _shadow_outside(crop_rgb, binary, background, fill_all)
    elif shadow is None:
        shadow = _shadow_outside(crop_rgb, binary, background, fill_all, exclude=binary > 0)
    return ColourAnalysis(
        fill_rgb=fill_all,
        palette=palette,
        stroke_rgb=stroke,
        stroke_width_px=width,
        stroke_confidence=stroke_confidence,
        shadow=shadow,
        fill_mask=fill_mask,
        background_rgb=background,
        notes=notes,
    )


def _background_colour(crop_rgb: np.ndarray, binary: np.ndarray) -> tuple[int, int, int] | None:
    ring = cv2.dilate(binary, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31))) > 0
    near = cv2.dilate(binary, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0
    selection = ring & ~near
    if selection.sum() < 20:
        selection = ~near
    if selection.sum() < 20:
        return None
    return _median_rgb(crop_rgb, selection)


def _nearest_assignment(lab: np.ndarray, binary: np.ndarray, centres: np.ndarray, fill_index: int) -> np.ndarray:
    """Per pixel of the mask: index of the nearest cluster centre (-1 outside the mask)."""
    distances = np.stack([np.linalg.norm(lab - centre, axis=2) for centre in centres])
    assigned = np.argmin(distances, axis=0)
    return np.where(binary > 0, assigned, -1)


def _touches(other: np.ndarray, fill: np.ndarray, share: float = 0.8) -> bool:
    """Whether most of ``other`` belongs to connected components that touch ``fill``.

    An outline or shadow hugs the letters; a second text colour forms its own letters."""
    count, labels = cv2.connectedComponents(other.astype(np.uint8), connectivity=8)
    grown = cv2.dilate(fill.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    touching = np.unique(labels[grown & other])
    touching = touching[touching > 0]
    covered = np.isin(labels, touching) & other
    return float(covered.sum()) >= share * float(other.sum())


def _classify_secondary(fill: np.ndarray, other: np.ndarray) -> tuple[str, tuple[float, float]]:
    """Outline if ``other`` extends beyond ``fill`` on all four sides by similar amounts,
    shadow if it is one-sided. Returns the kind and the (dx, dy) it is displaced by."""
    fy, fx = np.nonzero(fill)
    oy, ox = np.nonzero(other)
    left, right = fx.min() - ox.min(), ox.max() - fx.max()
    top, bottom = fy.min() - oy.min(), oy.max() - fy.max()
    sides = np.array([left, right, top, bottom], dtype=float)
    dx, dy = (right - left) / 2.0, (bottom - top) / 2.0
    if sides.min() >= 1 and sides.min() >= 0.5 * sides.max():
        return "stroke", (dx, dy)
    return "shadow", (float(right - left), float(bottom - top))


def _best_shift(fill: np.ndarray, target: np.ndarray, centre: tuple[int, int], radius: int = 3) -> tuple[int, int]:
    """Whole-pixel shift near ``centre`` that makes ``fill`` cover most of ``target``."""
    best, best_score = centre, -1.0
    height, width = fill.shape
    for dy in range(centre[1] - radius, centre[1] + radius + 1):
        for dx in range(centre[0] - radius, centre[0] + radius + 1):
            matrix = np.float32([[1, 0, dx], [0, 1, dy]])
            shifted = cv2.warpAffine(fill.astype(np.uint8), matrix, (width, height), flags=cv2.INTER_NEAREST)
            union = float(((shifted > 0) | target).sum())
            score = float(((shifted > 0) & target).sum()) / union if union else 0.0
            if score > best_score:
                best, best_score = (dx, dy), score
    return best


def _blur_estimate(
    crop_rgb: np.ndarray,
    fill: np.ndarray,
    shift: tuple[int, int],
    shadow_rgb: tuple[int, int, int],
    background: tuple[int, int, int] | None,
) -> float:
    """Gaussian sigma that best explains the shadow's coverage: the observed coverage
    (colour distance to the background, relative to the shadow colour's) is compared with
    the shifted fill blurred by candidate sigmas, outside the fill itself."""
    if background is None:
        return 0.0
    height, width = fill.shape
    matrix = np.float32([[1, 0, shift[0]], [0, 1, shift[1]]])
    shifted = cv2.warpAffine(fill.astype(np.uint8) * 255, matrix, (width, height), flags=cv2.INTER_NEAREST)
    lab_bg = _lab(np.array([[background]], dtype=np.uint8))[0, 0]
    lab_sh = _lab(np.array([[shadow_rgb]], dtype=np.uint8))[0, 0]
    span = float(np.linalg.norm(lab_sh - lab_bg))
    if span < 8:
        return 0.0
    coverage = np.clip(np.linalg.norm(_lab(crop_rgb) - lab_bg, axis=2) / span, 0, 1)
    wide = cv2.dilate(shifted, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31))) > 0
    own = cv2.dilate(fill.astype(np.uint8) * 255, np.ones((3, 3), np.uint8)) > 0
    region = wide & ~own
    if region.sum() < 20:
        return 0.0
    best, best_error = 0.0, float("inf")
    for sigma in (0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0):
        model = shifted.astype(np.float32) / 255.0
        if sigma:
            model = cv2.GaussianBlur(model, (0, 0), sigma)
        error = float(((coverage - model)[region] ** 2).mean())
        if error < best_error - 1e-6:
            best, best_error = sigma, error
    return best


def _shadow_from_cluster(
    crop_rgb: np.ndarray,
    binary: np.ndarray,
    cluster: np.ndarray,
    fill: np.ndarray,
    rgb: tuple[int, int, int],
    separation: float,
) -> ShadowAnalysis:
    _, (cdx, cdy) = _classify_secondary(fill, cluster & (binary > 0))
    shift = _best_shift(fill, cluster, (int(round(cdx)), int(round(cdy))))
    return ShadowAnalysis(rgb, float(shift[0]), float(shift[1]), _blur_estimate(crop_rgb, fill, shift, rgb, _background_colour(crop_rgb, binary)), round(min(1.0, separation / 60), 2))


def _shadow_outside(
    crop_rgb: np.ndarray,
    binary: np.ndarray,
    background: tuple[int, int, int] | None,
    fill_rgb: tuple[int, int, int],
    exclude: np.ndarray | None = None,
) -> ShadowAnalysis | None:
    """Look for a displaced copy of the text just outside the mask."""
    if background is None:
        return None
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (29, 29))
    ring = (cv2.dilate(binary, kernel) > 0) & (binary == 0)
    if exclude is not None:
        ring &= ~exclude
    difference = np.linalg.norm(_lab(crop_rgb) - _lab(np.array([[background]], dtype=np.uint8)), axis=2)
    candidate = ring & (difference > 10)
    area = int((binary > 0).sum())
    if candidate.sum() < 0.05 * area:
        return None
    fill = binary > 0
    shift = _best_shift(fill, candidate, (3, 3), radius=12)
    if shift == (0, 0):
        return None
    matrix = np.float32([[1, 0, shift[0]], [0, 1, shift[1]]])
    height, width = fill.shape
    shifted = cv2.warpAffine(fill.astype(np.uint8), matrix, (width, height), flags=cv2.INTER_NEAREST) > 0
    covered = candidate & shifted
    explained = float(covered.sum()) / float(candidate.sum())
    if explained < 0.5 or covered.sum() < 0.04 * area:
        return None
    return ShadowAnalysis(
        _median_rgb(crop_rgb, covered), float(shift[0]), float(shift[1]),
        _blur_estimate(crop_rgb, fill, shift, _median_rgb(crop_rgb, covered), background),
        round(min(1.0, explained), 2),
    )
