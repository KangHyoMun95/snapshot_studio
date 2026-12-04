"""Turn raw provider detections into validated text regions in original-image coordinates."""

import math
from dataclasses import dataclass
from typing import Any

from app.processing.geometry import (
    BoundingBox,
    GeometryError,
    Polygon,
    ResizeTransform,
    clip_polygon,
    normalize_polygon,
    polygon_bounding_box,
    reading_order,
    rotation_degrees,
)
from app.providers.ocr.base import ProviderOutputError, RawDetection


@dataclass(frozen=True)
class NormalizedRegion:
    reading_order: int
    text: str
    polygon: Polygon
    bounding_box: BoundingBox
    detection_confidence: float | None
    recognition_confidence: float | None
    rotation_degrees: float
    language: str | None


@dataclass(frozen=True)
class NormalizationResult:
    regions: list[NormalizedRegion]
    warnings: list[str]


def _confidence(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("confidence must be a number")
    if not math.isfinite(value) or not 0.0 <= value <= 1.0:
        raise ValueError("confidence must be within [0, 1]")
    return float(value)


def normalize_detections(
    detections: Any, transform: ResizeTransform
) -> NormalizationResult:
    """Validate detections and map them to original-image coordinates.

    A malformed provider response as a whole raises ``ProviderOutputError``. A single
    malformed detection is dropped and reported in ``warnings`` so one bad item does not
    discard the rest, and nothing is dropped silently.
    """
    if not isinstance(detections, list):
        raise ProviderOutputError("Provider output must be a list of detections")

    candidates: list[NormalizedRegion] = []
    warnings: list[str] = []
    for index, detection in enumerate(detections):
        try:
            candidates.append(_normalize_one(detection, transform))
        except (ValueError, TypeError) as error:
            # GeometryError is a ValueError.
            warnings.append(f"Detection {index} was dropped: {error}")

    boxes = [region.bounding_box for region in candidates]
    ordered = [candidates[i] for i in reading_order(boxes)]
    regions = [
        NormalizedRegion(**{**region.__dict__, "reading_order": order})
        for order, region in enumerate(ordered)
    ]
    return NormalizationResult(regions, warnings)


def _normalize_one(detection: Any, transform: ResizeTransform) -> NormalizedRegion:
    if not isinstance(detection, RawDetection):
        raise ValueError("not a RawDetection")
    if not isinstance(detection.text, str) or not detection.text.strip():
        raise ValueError("empty or non-text content")

    polygon = normalize_polygon(detection.polygon)
    polygon = transform.to_original(polygon)
    polygon = clip_polygon(polygon, transform.original_width, transform.original_height)
    try:
        polygon = normalize_polygon(polygon)
        box = polygon_bounding_box(polygon, transform.original_width, transform.original_height)
    except GeometryError as error:
        raise GeometryError(f"polygon is outside the image or degenerate ({error})") from error

    return NormalizedRegion(
        reading_order=0,
        text=detection.text.strip(),
        polygon=polygon,
        bounding_box=box,
        detection_confidence=_confidence(detection.detection_confidence),
        recognition_confidence=_confidence(detection.recognition_confidence),
        rotation_degrees=rotation_degrees(polygon),
        language=detection.language,
    )
