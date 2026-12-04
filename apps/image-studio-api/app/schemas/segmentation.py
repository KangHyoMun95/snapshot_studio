from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.domain.segmentation import Mask, SegmentationRun
from app.providers.segmentation.base import ProviderCapabilities
from app.providers.segmentation.holder import SegmentationProviderHolder


class PointPromptModel(BaseModel):
    """A click in original-image pixels. ``foreground`` false marks background."""

    model_config = ConfigDict(extra="forbid")

    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)
    foreground: bool


class BoxPromptModel(BaseModel):
    """Half-open box in original-image pixels: [x, x + width) x [y, y + height)."""

    model_config = ConfigDict(extra="forbid")

    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)
    width: float = Field(allow_inf_nan=False)
    height: float = Field(allow_inf_nan=False)


class SegmentationRunCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    points: list[PointPromptModel] = Field(default_factory=list, max_length=64)
    box: BoxPromptModel | None = None


class SegmentationRunResponse(BaseModel):
    id: str
    project_id: str
    source_asset_id: str
    provider: str
    model_id: str | None
    prompts: dict[str, Any]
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
    provider_metadata: dict[str, Any]
    mask_count: int

    @classmethod
    def from_domain(cls, run: SegmentationRun) -> "SegmentationRunResponse":
        prompts = run.prompts
        return cls(
            id=run.id,
            project_id=run.project_id,
            source_asset_id=run.source_asset_id,
            provider=run.provider,
            model_id=run.model_id,
            prompts={
                "points": [
                    {"x": p.x, "y": p.y, "foreground": p.foreground} for p in prompts.points
                ],
                "box": (
                    {
                        "x": prompts.box.x,
                        "y": prompts.box.y,
                        "width": prompts.box.width,
                        "height": prompts.box.height,
                    }
                    if prompts.box
                    else None
                ),
            },
            config=run.config,
            status=run.status.value,
            image_width=run.image_width,
            image_height=run.image_height,
            created_at=run.created_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            duration_ms=run.duration_ms,
            error_code=run.error_code,
            error_message=run.error_message,
            provider_metadata=run.provider_metadata,
            mask_count=run.mask_count,
        )


class MaskResponse(BaseModel):
    """Mask metadata. Pixels: ``GET content_url`` returns a lossless 8-bit grayscale PNG of
    the source image's size; binary masks use 0 = excluded and 255 = selected."""

    id: str
    project_id: str
    source_asset_id: str
    run_id: str | None
    parent_mask_id: str | None
    kind: str
    origin: str
    width: int
    height: int
    selected_pixels: int
    score: float | None
    revision: int
    created_at: str
    provenance: dict[str, Any]
    content_url: str

    @classmethod
    def from_domain(cls, mask: Mask) -> "MaskResponse":
        return cls(
            id=mask.asset_id,
            project_id=mask.project_id,
            source_asset_id=mask.source_asset_id,
            run_id=mask.run_id,
            parent_mask_id=mask.parent_mask_id,
            kind=mask.kind.value,
            origin=mask.origin.value,
            width=mask.width,
            height=mask.height,
            selected_pixels=mask.selected_pixels,
            score=mask.score,
            revision=mask.revision,
            created_at=mask.created_at,
            provenance=mask.provenance,
            content_url=f"/api/v1/projects/{mask.project_id}/assets/{mask.asset_id}/content",
        )


class CapabilitiesModel(BaseModel):
    supports_point_prompts: bool
    supports_box_prompt: bool
    supports_soft_mask: bool
    requires_prompt: bool
    max_points: int

    @classmethod
    def from_domain(cls, capabilities: ProviderCapabilities) -> "CapabilitiesModel":
        return cls(**vars(capabilities))


class ProviderInfoResponse(BaseModel):
    name: str
    model_id: str | None
    capabilities: CapabilitiesModel
    installed: bool
    ready: bool
    detail: str | None

    @classmethod
    def from_holder(cls, holder: SegmentationProviderHolder) -> "ProviderInfoResponse":
        status = holder.status()
        return cls(
            name=holder.name,
            model_id=holder.model_id,
            capabilities=CapabilitiesModel.from_domain(holder.capabilities),
            installed=status.installed,
            ready=status.ready,
            detail=status.detail,
        )
