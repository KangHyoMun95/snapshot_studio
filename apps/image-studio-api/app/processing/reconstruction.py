"""Pixel pipeline around a reconstruction provider: mask growth, processing region,
compositing. Pure NumPy / OpenCV, no database and no engine.

Pixels outside the (expanded) mask are copied from the source, so with the default hard
composite they are byte-identical to it. ``feather_px > 0`` blends the provider's output
into the source over that many pixels *outside* the mask edge. That only has an effect for
engines that redraw their context (LaMa returns a slightly different image everywhere);
the OpenCV methods leave the context untouched, so there it changes nothing.
"""

import math

import cv2
import numpy as np

from app.domain.segmentation import EXCLUDED, SELECTED
from app.processing.geometry import BoundingBox
from app.processing.text_mask import MAX_RADIUS, ensure_binary


def expand_mask(mask: np.ndarray, px: int) -> np.ndarray:
    """Binary mask grown by ``px`` pixels (round kernel); ``px == 0`` returns a copy."""
    ensure_binary(mask)
    if not 0 <= px <= MAX_RADIUS:
        raise ValueError(f"mask_expand_px must be in 0..{MAX_RADIUS}")
    if px == 0:
        return mask.copy()
    size = 2 * px + 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))
    return cv2.dilate(mask, kernel)


def processing_region(mask: np.ndarray, padding_px: int) -> BoundingBox | None:
    """Bounding box of the selected pixels grown by ``padding_px`` and clipped to the image;
    ``None`` for an empty mask."""
    rows = np.flatnonzero((mask == SELECTED).any(axis=1))
    if rows.size == 0:
        return None
    columns = np.flatnonzero((mask == SELECTED).any(axis=0))
    height, width = mask.shape
    left = max(int(columns[0]) - padding_px, 0)
    top = max(int(rows[0]) - padding_px, 0)
    right = min(int(columns[-1]) + 1 + padding_px, width)
    bottom = min(int(rows[-1]) + 1 + padding_px, height)
    return BoundingBox(left, top, right - left, bottom - top)


def crop(array: np.ndarray, region: BoundingBox) -> np.ndarray:
    return np.ascontiguousarray(
        array[region.y : region.y + region.height, region.x : region.x + region.width]
    )


def composite(
    source: np.ndarray,
    filled_crop: np.ndarray,
    mask: np.ndarray,
    region: BoundingBox,
    feather_px: float = 0.0,
) -> np.ndarray:
    """Copy of ``source`` (H x W x 3) whose masked pixels come from ``filled_crop``.

    ``mask`` is the full-size binary mask that was filled, ``region`` the crop's place.
    """
    if filled_crop.shape != (region.height, region.width, 3):
        raise ValueError("The filled crop does not match the processing region")
    if mask.shape != source.shape[:2]:
        raise ValueError("The mask does not match the source size")
    if not math.isfinite(feather_px) or not 0 <= feather_px <= MAX_RADIUS:
        raise ValueError(f"feather_px must be in 0..{MAX_RADIUS}")
    out = source.copy()
    window = (slice(region.y, region.y + region.height), slice(region.x, region.x + region.width))
    hole = mask[window] == SELECTED
    if feather_px == 0:
        target = out[window]
        target[hole] = filled_crop[hole]
        return out
    alpha = hole.astype(np.float32)
    alpha = np.maximum(alpha, cv2.GaussianBlur(alpha, (0, 0), sigmaX=feather_px))
    alpha = alpha[..., None]
    blended = source[window].astype(np.float32) * (1 - alpha) + filled_crop.astype(np.float32) * alpha
    out[window] = np.clip(np.rint(blended), 0, 255).astype(np.uint8)
    return out


def union_masks(masks: list[np.ndarray]) -> np.ndarray:
    if not masks:
        raise ValueError("Nothing to combine")
    merged = np.zeros(masks[0].shape, dtype=bool)
    for mask in masks:
        ensure_binary(mask)
        if mask.shape != merged.shape:
            raise ValueError("Masks of different sizes cannot be combined")
        merged |= mask == SELECTED
    return np.where(merged, SELECTED, EXCLUDED).astype(np.uint8)
