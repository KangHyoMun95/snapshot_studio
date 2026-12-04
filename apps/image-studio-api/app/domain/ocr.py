"""OCR domain records. Independent of FastAPI, SQLite and OCR engines."""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from app.processing.geometry import BoundingBox, Polygon


class OcrRunStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


@dataclass(frozen=True)
class OcrRun:
    """One OCR execution over one source asset. Runs are never overwritten."""

    id: str
    project_id: str
    source_asset_id: str
    provider: str
    model_id: str | None
    config: dict[str, Any]
    status: OcrRunStatus
    created_at: str
    image_width: int | None = None  # dimensions of the EXIF-oriented image the regions refer to
    image_height: int | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    warnings: list[str] = field(default_factory=list)
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    region_count: int = 0


@dataclass(frozen=True)
class RegionCorrection:
    """User edits. Kept apart from the raw OCR output, which is never modified."""

    text: str | None
    polygon: Polygon | None
    bounding_box: BoundingBox | None
    updated_at: str


@dataclass(frozen=True)
class TextRegion:
    """A detected text region in original-image (EXIF-oriented) pixel coordinates."""

    id: str
    run_id: str
    source_asset_id: str
    reading_order: int
    text: str
    polygon: Polygon
    bounding_box: BoundingBox
    detection_confidence: float | None
    recognition_confidence: float | None
    rotation_degrees: float | None
    language: str | None
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    correction: RegionCorrection | None = None
