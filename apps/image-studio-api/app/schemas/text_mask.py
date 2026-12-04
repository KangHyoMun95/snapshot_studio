from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.domain.text_mask import TextMask
from app.processing.text_mask import (
    MAX_RADIUS,
    METHODS,
    POLARITIES,
    ExtractionParams,
    RefineParams,
)
from app.schemas.segmentation import MaskResponse

Number = Field(allow_inf_nan=False)


class RefineParamsModel(BaseModel):
    """Morphological refinement; radii in pixels, 0 disables a step."""

    model_config = ConfigDict(extra="forbid")

    open_px: int = Field(0, ge=0, le=MAX_RADIUS)
    close_px: int = Field(0, ge=0, le=MAX_RADIUS)
    erode_px: int = Field(0, ge=0, le=MAX_RADIUS)
    dilate_px: int = Field(0, ge=0, le=MAX_RADIUS)
    min_component_area: int = Field(0, ge=0, le=10_000_000)
    fill_holes_max_area: int = Field(0, ge=0, le=10_000_000)
    expand_px: int = Field(0, ge=0, le=MAX_RADIUS)

    def to_domain(self) -> RefineParams:
        return RefineParams(**self.model_dump())


class ExtractionParamsModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    method: Literal["color_distance", "local_contrast", "adaptive_threshold"] = "local_contrast"
    padding_px: int = Field(2, ge=0, le=MAX_RADIUS)
    min_contrast: float = Field(8.0, ge=0, le=200, allow_inf_nan=False)
    threshold: float | None = Field(None, ge=0, le=200, allow_inf_nan=False)
    window_px: int | None = Field(None, ge=3, le=201)
    polarity: Literal["auto", "dark", "light", "both"] = "auto"
    adaptive_offset: float = Field(8.0, ge=0, le=100, allow_inf_nan=False)
    refine: RefineParamsModel = Field(default_factory=RefineParamsModel)

    def to_domain(self) -> ExtractionParams:
        data = self.model_dump()
        data["refine"] = self.refine.to_domain()
        return ExtractionParams(**data)


assert set(ExtractionParamsModel.model_fields["method"].annotation.__args__) == set(METHODS)  # type: ignore[union-attr]
assert set(ExtractionParamsModel.model_fields["polarity"].annotation.__args__) == set(POLARITIES)  # type: ignore[union-attr]


class BoundingBoxModel(BaseModel):
    """Half-open box in original-image pixels: [x, x + width) x [y, y + height)."""

    model_config = ConfigDict(extra="forbid")

    x: float = Number
    y: float = Number
    width: float = Field(gt=0, allow_inf_nan=False)
    height: float = Field(gt=0, allow_inf_nan=False)


class RotatedBoxModel(BaseModel):
    """Box rotated clockwise on screen by ``angle_degrees`` around its centre."""

    model_config = ConfigDict(extra="forbid")

    center_x: float = Number
    center_y: float = Number
    width: float = Field(gt=0, allow_inf_nan=False)
    height: float = Field(gt=0, allow_inf_nan=False)
    angle_degrees: float = Field(allow_inf_nan=False, ge=-360, le=360)


class CustomRegionModel(BaseModel):
    """A user-chosen region; exactly one shape, in original-image pixels."""

    model_config = ConfigDict(extra="forbid")

    polygon: list[tuple[float, float]] | None = Field(None, min_length=3, max_length=256)
    bounding_box: BoundingBoxModel | None = None
    rotated_box: RotatedBoxModel | None = None

    @model_validator(mode="after")
    def _one_shape(self) -> "CustomRegionModel":
        shapes = [s for s in (self.polygon, self.bounding_box, self.rotated_box) if s is not None]
        if len(shapes) != 1:
            raise ValueError("Give exactly one of polygon, bounding_box, rotated_box")
        return self


class TextMaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text_region_id: str | None = None
    custom_region: CustomRegionModel | None = None
    params: ExtractionParamsModel = Field(default_factory=ExtractionParamsModel)


class TextMaskRefine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    refine: RefineParamsModel


class TextMaskCombine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mask_ids: list[str] = Field(min_length=2, max_length=64)
    operation: Literal["union", "intersection"] = "union"


class SoftMaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feather_px: float = Field(2.0, ge=0, le=MAX_RADIUS, allow_inf_nan=False)


class TextMaskResponse(MaskResponse):
    """A mask plus its text-mask facts. Pixels: see ``MaskResponse.content_url``; soft
    masks (``kind == "soft"``) hold coverage 0..255 instead of 0/255."""

    root_mask_id: str
    text_region_id: str | None
    operation: str
    method: str | None
    parameters: dict[str, Any]
    region_polygon: list[tuple[float, float]] | None
    provider_metadata: dict[str, Any]
    source_mask_ids: list[str]
    warnings: list[str]

    @classmethod
    def from_text_mask(cls, text_mask: TextMask) -> "TextMaskResponse":
        base = MaskResponse.from_domain(text_mask.mask)
        info = text_mask.info
        return cls(
            **base.model_dump(),
            root_mask_id=info.root_mask_id,
            text_region_id=info.text_region_id,
            operation=info.operation.value,
            method=info.method,
            parameters=info.parameters,
            region_polygon=info.region_polygon,
            provider_metadata=info.provider_metadata,
            source_mask_ids=info.source_mask_ids,
            warnings=list(info.provider_metadata.get("warnings", [])),
        )
