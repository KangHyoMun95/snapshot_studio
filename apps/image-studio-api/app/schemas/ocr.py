from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.domain.ocr import OcrRun, TextRegion
from app.processing.geometry import BoundingBox


class BoundingBoxModel(BaseModel):
    """Half-open box in original-image pixels: covers [x, x + width) x [y, y + height)."""

    x: int
    y: int
    width: int
    height: int

    @classmethod
    def from_domain(cls, box: BoundingBox) -> "BoundingBoxModel":
        return cls(x=box.x, y=box.y, width=box.width, height=box.height)


class OcrRunCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Literal["vi", "en"] = "vi"
    max_inference_side: int = Field(default=2048, ge=320, le=8192)


class OcrRunResponse(BaseModel):
    id: str
    project_id: str
    source_asset_id: str
    provider: str
    model_id: str | None
    config: dict[str, Any]
    status: str
    image_width: int | None
    image_height: int | None
    created_at: str
    started_at: str | None
    finished_at: str | None
    duration_ms: int | None
    error_code: str | None
    error_message: str | None
    warnings: list[str]
    provider_metadata: dict[str, Any]
    region_count: int

    @classmethod
    def from_domain(cls, run: OcrRun) -> "OcrRunResponse":
        return cls(**{**vars(run), "status": run.status.value})


class TextRegionResponse(BaseModel):
    """A region with the raw OCR output (``raw_*``) kept apart from user corrections."""

    id: str
    run_id: str
    source_asset_id: str
    reading_order: int
    raw_text: str
    raw_polygon: list[list[float]]
    raw_bbox: BoundingBoxModel
    detection_confidence: float | None
    recognition_confidence: float | None
    rotation_degrees: float | None
    language: str | None
    provider_metadata: dict[str, Any]
    corrected_text: str | None
    corrected_polygon: list[list[float]] | None
    corrected_bbox: BoundingBoxModel | None
    corrected_at: str | None

    @classmethod
    def from_domain(cls, region: TextRegion) -> "TextRegionResponse":
        correction = region.correction
        return cls(
            id=region.id,
            run_id=region.run_id,
            source_asset_id=region.source_asset_id,
            reading_order=region.reading_order,
            raw_text=region.text,
            raw_polygon=[list(point) for point in region.polygon],
            raw_bbox=BoundingBoxModel.from_domain(region.bounding_box),
            detection_confidence=region.detection_confidence,
            recognition_confidence=region.recognition_confidence,
            rotation_degrees=region.rotation_degrees,
            language=region.language,
            provider_metadata=region.provider_metadata,
            corrected_text=correction.text if correction else None,
            corrected_polygon=(
                [list(point) for point in correction.polygon]
                if correction and correction.polygon
                else None
            ),
            corrected_bbox=(
                BoundingBoxModel.from_domain(correction.bounding_box)
                if correction and correction.bounding_box
                else None
            ),
            corrected_at=correction.updated_at if correction else None,
        )


class TextRegionUpdate(BaseModel):
    """Only provided fields change; ``null`` clears that correction (restores the raw value)."""

    model_config = ConfigDict(extra="forbid")

    text: str | None = None
    polygon: list[list[float]] | None = None
