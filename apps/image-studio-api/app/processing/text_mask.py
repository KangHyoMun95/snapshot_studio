"""Text pixel extraction inside OCR regions, and binary/soft mask refinement.

A text box is not a text mask: OCR gives a region, this module separates the text
pixels from the background pixels inside it. All coordinates are pixels of the
EXIF-oriented original image, origin top-left; a pixel ``(i, j)`` covers the square
``[i, i + 1) x [j, j + 1)`` (the same convention as the half-open boxes elsewhere).

Everything runs on a crop around the region, then the result is pasted back at the
crop offset, so the output mask always has the size of the full image.

Binary masks (0 / 255) and soft masks (coverage 0..255) are different artefacts:
``soften`` turns a binary mask into a separate soft one and never the reverse.

Limits (also in docs/decisions/0005-text-mask-extraction.md): colour-based
extraction cannot separate text from background pixels of the same colour, treats
the outline and shadow as text when they differ from the background (usually what
removal needs), and handles only one dominant background colour per region
(``local_contrast`` copes with smooth gradients, not with busy patterns).
"""

import math
from dataclasses import asdict, dataclass, field
from typing import Any

import cv2
import numpy as np

from app.domain.segmentation import EXCLUDED, SELECTED
from app.processing.geometry import GeometryError, Polygon

METHODS = ("color_distance", "local_contrast", "adaptive_threshold")
POLARITIES = ("auto", "dark", "light", "both")

MAX_RADIUS = 64  # largest morphology/padding radius accepted, in pixels


class TextMaskError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class RefineParams:
    """Morphological refinement. Radii are in pixels; 0 disables a step.

    Order: open, close, erode, dilate, component filter, hole filling (all confined to
    the region when one is given), then ``expand_px`` which may grow past the region
    edge to catch anti-aliasing, outlines and shadows.
    """

    open_px: int = 0
    close_px: int = 0
    erode_px: int = 0
    dilate_px: int = 0
    min_component_area: int = 0  # drop 8-connected components smaller than this (pixels)
    fill_holes_max_area: int = 0  # fill enclosed holes up to this area (0 = keep all holes)
    expand_px: int = 0  # edge expansion with a round kernel, not confined to the region


@dataclass(frozen=True)
class ExtractionParams:
    method: str = "local_contrast"
    padding_px: int = 2  # grow the region by this many pixels before extracting
    min_contrast: float = 8.0  # CIE76 colour distance below which a pixel is background
    threshold: float | None = None  # fixed distance threshold; None = automatic (Otsu)
    window_px: int | None = None  # local background window (local_contrast), None = automatic
    polarity: str = "auto"  # adaptive_threshold only: which side of the local mean is text
    adaptive_offset: float = 8.0  # adaptive_threshold only: grey levels from the local mean
    refine: RefineParams = field(default_factory=RefineParams)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def validate_params(params: ExtractionParams) -> None:
    if params.method not in METHODS:
        raise TextMaskError("invalid_method", f"Unknown extraction method: {params.method}")
    if params.polarity not in POLARITIES:
        raise TextMaskError("invalid_parameters", f"Unknown polarity: {params.polarity}")
    if not 0 <= params.padding_px <= MAX_RADIUS:
        raise TextMaskError("invalid_parameters", f"padding_px must be in 0..{MAX_RADIUS}")
    if not math.isfinite(params.min_contrast) or params.min_contrast < 0:
        raise TextMaskError("invalid_parameters", "min_contrast must be a non-negative number")
    if params.threshold is not None and (
        not math.isfinite(params.threshold) or params.threshold < 0
    ):
        raise TextMaskError("invalid_parameters", "threshold must be a non-negative number")
    if params.window_px is not None and not 3 <= params.window_px <= 201:
        raise TextMaskError("invalid_parameters", "window_px must be in 3..201")
    if not math.isfinite(params.adaptive_offset):
        raise TextMaskError("invalid_parameters", "adaptive_offset must be finite")
    validate_refine(params.refine)


def validate_refine(refine: RefineParams) -> None:
    for name in ("open_px", "close_px", "erode_px", "dilate_px", "expand_px"):
        if not 0 <= getattr(refine, name) <= MAX_RADIUS:
            raise TextMaskError("invalid_parameters", f"{name} must be in 0..{MAX_RADIUS}")
    for name in ("min_component_area", "fill_holes_max_area"):
        if getattr(refine, name) < 0:
            raise TextMaskError("invalid_parameters", f"{name} must not be negative")


# --- geometry ------------------------------------------------------------------------


def rotated_box_polygon(
    center_x: float, center_y: float, width: float, height: float, angle_degrees: float
) -> Polygon:
    """Corners (top-left, top-right, bottom-right, bottom-left of the unrotated box) of a
    box rotated clockwise on screen by ``angle_degrees`` around its centre."""
    if width <= 0 or height <= 0:
        raise GeometryError("A rotated box needs a positive width and height")
    angle = math.radians(angle_degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    corners = [(-width / 2, -height / 2), (width / 2, -height / 2), (width / 2, height / 2)]
    corners.append((-width / 2, height / 2))
    return [(center_x + dx * cos - dy * sin, center_y + dx * sin + dy * cos) for dx, dy in corners]


def box_polygon(x: float, y: float, width: float, height: float) -> Polygon:
    if width <= 0 or height <= 0:
        raise GeometryError("A box needs a positive width and height")
    return [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]


def rasterize_polygon(polygon: Polygon, width: int, height: int, origin: tuple[int, int] = (0, 0)):
    """Fill ``polygon`` (image coordinates) into a ``height x width`` 0/255 array whose
    top-left pixel is ``origin`` in image coordinates. A pixel is selected when its centre
    lies inside the polygon (edges included)."""
    out = np.zeros((height, width), dtype=np.uint8)
    rectangle = _axis_aligned_rectangle(polygon)
    if rectangle is not None:
        # Exact: a pixel is in when its centre is in the half-open box.
        x0, y0, x1, y1 = rectangle
        col0 = max(math.ceil(x0 - 0.5) - origin[0], 0)
        col1 = min(math.ceil(x1 - 0.5) - origin[0], width)
        row0 = max(math.ceil(y0 - 0.5) - origin[1], 0)
        row1 = min(math.ceil(y1 - 0.5) - origin[1], height)
        if col1 > col0 and row1 > row0:
            out[row0:row1, col0:col1] = SELECTED
        return out
    # Other shapes: draw on a supersampled canvas (OpenCV fills edges inclusively, which
    # alone would add about half a pixel along slanted edges) and keep each pixel's
    # central sub-sample. The factor shrinks for very large crops to bound memory.
    factor = int(min(8, max(1, math.isqrt(16_000_000 // max(height * width, 1)))))
    canvas = np.zeros((height * factor, width * factor), dtype=np.uint8)
    points = np.array(
        [
            [(x - origin[0]) * factor - 0.5, (y - origin[1]) * factor - 0.5]
            for x, y in polygon
        ]
    )
    cv2.fillPoly(canvas, [np.round(points).astype(np.int32)], SELECTED, lineType=cv2.LINE_8)
    centre = factor // 2
    return np.ascontiguousarray(canvas[centre::factor, centre::factor])


def _axis_aligned_rectangle(polygon: Polygon) -> tuple[float, float, float, float] | None:
    if len(polygon) != 4:
        return None
    xs = sorted({x for x, _ in polygon})
    ys = sorted({y for _, y in polygon})
    if len(xs) != 2 or len(ys) != 2:
        return None
    if len({(x, y) for x, y in polygon}) != 4:
        return None
    return xs[0], ys[0], xs[1], ys[1]


def _kernel(radius: int) -> np.ndarray:
    size = 2 * radius + 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def _odd(value: float, low: int, high: int) -> int:
    number = int(round(value))
    number = min(max(number, low), high)
    return number if number % 2 == 1 else number + 1


# --- extraction ----------------------------------------------------------------------


@dataclass(frozen=True)
class ExtractionResult:
    mask: np.ndarray  # full image size, uint8 0/255
    info: dict[str, Any]  # what was measured (threshold used, background colour, warnings)


def extract_text_mask(
    image_rgb: np.ndarray, polygon: Polygon, params: ExtractionParams
) -> ExtractionResult:
    """Binary text mask for one region, in original-image coordinates.

    ``image_rgb`` is ``H x W x 3`` uint8. The polygon may be rotated and may extend past
    the image (it is clipped). Raises ``GeometryError`` when it lies outside the image.
    """
    validate_params(params)
    if image_rgb.ndim != 3 or image_rgb.shape[2] != 3 or image_rgb.dtype != np.uint8:
        raise ValueError("image_rgb must be an HxWx3 uint8 array")
    height, width = image_rgb.shape[:2]

    window = _window_for(polygon, params)
    margin = params.padding_px + params.refine.expand_px + (window // 2 if window else 0)
    left = max(math.floor(min(x for x, _ in polygon)) - margin, 0)
    top = max(math.floor(min(y for _, y in polygon)) - margin, 0)
    right = min(math.ceil(max(x for x, _ in polygon)) + margin, width)
    bottom = min(math.ceil(max(y for _, y in polygon)) + margin, height)
    inside = (
        min(x for x, _ in polygon) < width
        and max(x for x, _ in polygon) > 0
        and min(y for _, y in polygon) < height
        and max(y for _, y in polygon) > 0
    )
    if not inside or right <= left or bottom <= top:
        raise GeometryError("The region lies outside the image")

    crop = np.ascontiguousarray(image_rgb[top:bottom, left:right])
    crop_h, crop_w = crop.shape[:2]
    region = rasterize_polygon(polygon, crop_w, crop_h, (left, top))
    if params.padding_px > 0:
        region = cv2.dilate(region, _kernel(params.padding_px))
    # Pixels outside the image cannot be text, so clipping at the crop is exact.
    if not region.any():
        raise GeometryError("The region does not cover any pixel")

    info: dict[str, Any] = {"crop": [left, top, crop_w, crop_h], "warnings": []}
    if params.method == "adaptive_threshold":
        selected = _adaptive(crop, region, params, window, info)
    else:
        selected = _color_distance(crop, region, params, window, info)

    selected = _refine(selected, region, params.refine)
    full = np.zeros((height, width), dtype=np.uint8)
    full[top:bottom, left:right] = selected
    info["selected_pixels"] = int((full == SELECTED).sum())
    if info["selected_pixels"] == 0:
        info["warnings"].append("no_text_pixels_found")
    return ExtractionResult(full, info)


def _window_for(polygon: Polygon, params: ExtractionParams) -> int:
    """Window of the local background estimate, 0 when the method does not use one."""
    if params.method == "color_distance":
        return 0
    if params.window_px is not None:
        return _odd(params.window_px, 3, 201)
    xs = [x for x, _ in polygon]
    ys = [y for _, y in polygon]
    short_side = min(max(xs) - min(xs), max(ys) - min(ys))
    # Strokes are far thinner than the line height, so a window of about 0.8 x the short
    # side is dominated by background even for bold fonts. Rotated regions use the
    # axis-aligned box, which overestimates and only makes the estimate smoother.
    return _odd(0.8 * short_side, 5, 81)


def _lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb.astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)


def _border_band(region: np.ndarray) -> np.ndarray:
    """Pixels in the outer 2 px of the region: where background is expected."""
    inner = cv2.erode(region, _kernel(1), iterations=2, borderType=cv2.BORDER_CONSTANT, borderValue=0)
    band = (region > 0) & (inner == 0)
    return band if band.sum() >= 8 else region > 0


def _color_distance(
    crop: np.ndarray, region: np.ndarray, params: ExtractionParams, window: int, info: dict[str, Any]
) -> np.ndarray:
    lab = _lab(crop)
    if params.method == "local_contrast":
        smoothed = cv2.medianBlur(crop, window)
        background = _lab(smoothed)
        info["window_px"] = window
    else:
        band = _border_band(region)
        colour = np.median(lab[band], axis=0)
        background = np.broadcast_to(colour, lab.shape)
        info["background_lab"] = [round(float(v), 2) for v in colour]
    distance = np.linalg.norm(lab - background, axis=2)

    inside = region > 0
    values = distance[inside]
    if values.size == 0 or float(values.max()) < params.min_contrast:
        info["warnings"].append("low_contrast")
        info["threshold"] = None
        return np.zeros_like(region)
    if params.threshold is not None:
        threshold = float(params.threshold)
        info["threshold_source"] = "fixed"
    else:
        threshold = max(_otsu(values), params.min_contrast)
        info["threshold_source"] = "otsu"
    info["threshold"] = round(threshold, 2)
    return np.where(inside & (distance > threshold), SELECTED, EXCLUDED).astype(np.uint8)


def _otsu(values: np.ndarray) -> float:
    """Otsu threshold of colour distances (0..~150, clipped to 0..127.5 for the histogram)."""
    scaled = np.clip(values * 2.0, 0, 255).astype(np.uint8).reshape(-1, 1)
    threshold, _ = cv2.threshold(scaled, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return float(threshold) / 2.0


def _adaptive(
    crop: np.ndarray, region: np.ndarray, params: ExtractionParams, window: int, info: dict[str, Any]
) -> np.ndarray:
    gray = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY)
    offset = int(round(abs(params.adaptive_offset)))
    block = max(window, 3)
    info["window_px"] = block
    dark = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, block, offset
    )
    light = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, block, -offset
    )
    polarity = params.polarity
    if polarity == "auto":
        inside = region > 0
        otsu, _ = cv2.threshold(gray[inside].reshape(-1, 1), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        background = float(np.median(gray[_border_band(region)]))
        polarity = "dark" if background > otsu else "light"
    info["polarity"] = polarity
    chosen = {"dark": dark, "light": light, "both": cv2.bitwise_or(dark, light)}[polarity]
    selected = np.where((region > 0) & (chosen > 0), SELECTED, EXCLUDED).astype(np.uint8)
    if not selected.any():
        info["warnings"].append("low_contrast")
    return selected


# --- refinement ----------------------------------------------------------------------


def _refine(mask: np.ndarray, region: np.ndarray, refine: RefineParams) -> np.ndarray:
    """Apply ``refine`` to a crop-sized binary mask. ``region`` confines every step except
    ``expand_px``; pass an all-255 array to confine nothing."""
    out = mask.copy()
    confine = region > 0
    if refine.open_px:
        out = cv2.morphologyEx(out, cv2.MORPH_OPEN, _kernel(refine.open_px))
    if refine.close_px:
        out = cv2.morphologyEx(out, cv2.MORPH_CLOSE, _kernel(refine.close_px))
    if refine.erode_px:
        out = cv2.erode(out, _kernel(refine.erode_px))
    if refine.dilate_px:
        out = cv2.dilate(out, _kernel(refine.dilate_px))
    out[~confine] = EXCLUDED
    if refine.min_component_area > 0:
        out = _drop_small_components(out, refine.min_component_area)
    if refine.fill_holes_max_area > 0:
        out = _fill_holes(out, refine.fill_holes_max_area)
    if refine.expand_px:
        out = cv2.dilate(out, _kernel(refine.expand_px))
    return out


def refine_mask(mask: np.ndarray, refine: RefineParams) -> np.ndarray:
    """Refine a whole-image binary mask. Nothing is confined to a region here, so every
    step (including dilation) may act anywhere in the image."""
    validate_refine(refine)
    ensure_binary(mask)
    everything = np.full(mask.shape, SELECTED, dtype=np.uint8)
    return _refine(mask, everything, refine)


def _drop_small_components(mask: np.ndarray, min_area: int) -> np.ndarray:
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    keep = np.zeros(count, dtype=bool)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= min_area
    return np.where(keep[labels], SELECTED, EXCLUDED).astype(np.uint8)


def _fill_holes(mask: np.ndarray, max_area: int) -> np.ndarray:
    """Fill background components that do not touch the array edge and are small enough."""
    background = np.where(mask == SELECTED, 0, 255).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(background, connectivity=4)
    height, width = mask.shape
    out = mask.copy()
    for label in range(1, count):
        x, y, w, h, area = stats[label]
        touches_edge = x == 0 or y == 0 or x + w == width or y + h == height
        if not touches_edge and area <= max_area:
            out[labels == label] = SELECTED
    return out


def ensure_binary(mask: np.ndarray) -> None:
    if mask.ndim != 2 or mask.dtype != np.uint8:
        raise ValueError("A mask must be a 2-D uint8 array")
    if not np.isin(mask, (EXCLUDED, SELECTED)).all():
        raise ValueError("A binary mask may only contain the values 0 and 255")


def combine_masks(masks: list[np.ndarray], operation: str = "union") -> np.ndarray:
    """Union or intersection of equally sized binary masks."""
    if not masks:
        raise ValueError("Nothing to combine")
    for mask in masks:
        ensure_binary(mask)
        if mask.shape != masks[0].shape:
            raise ValueError("Masks of different sizes cannot be combined")
    stacked = np.stack([m == SELECTED for m in masks])
    if operation == "union":
        merged = stacked.any(axis=0)
    elif operation == "intersection":
        merged = stacked.all(axis=0)
    else:
        raise ValueError(f"Unknown operation: {operation}")
    return np.where(merged, SELECTED, EXCLUDED).astype(np.uint8)


def soften(mask: np.ndarray, feather_px: float) -> np.ndarray:
    """Soft blending mask: Gaussian blur (sigma = ``feather_px``) of a binary mask.

    The result holds coverage 0..255, is a separate artefact from its binary source,
    and ``feather_px = 0`` returns the binary values unchanged (still a soft mask).
    """
    ensure_binary(mask)
    if not math.isfinite(feather_px) or not 0 <= feather_px <= MAX_RADIUS:
        raise TextMaskError("invalid_parameters", f"feather_px must be in 0..{MAX_RADIUS}")
    if feather_px == 0:
        return mask.copy()
    return cv2.GaussianBlur(mask, (0, 0), sigmaX=feather_px, borderType=cv2.BORDER_CONSTANT)
