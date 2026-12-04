from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.domain.reconstruction import ReconstructionRun
from app.providers.reconstruction.base import ReconstructionConfig
from app.providers.reconstruction.registry import ReconstructionProviderHolder


class ReconstructionConfigModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field("opencv", max_length=40)
    method: str = Field("telea", max_length=40)
    inpaint_radius: int = Field(3, ge=1, le=50)
    mask_expand_px: int = Field(2, ge=0, le=64)
    region_padding_px: int = Field(48, ge=0, le=512)
    feather_px: float = Field(0.0, ge=0, le=64, allow_inf_nan=False)

    def to_domain(self) -> ReconstructionConfig:
        return ReconstructionConfig(**self.model_dump())


class ReconstructionRunCreate(BaseModel):
    """Remove the pixels of the listed masks (their union) with one configuration."""

    model_config = ConfigDict(extra="forbid")

    mask_ids: list[str] = Field(min_length=1, max_length=64)
    config: ReconstructionConfigModel = Field(default_factory=ReconstructionConfigModel)


class ReconstructionCompare(BaseModel):
    """Run several configurations on the same masks so the results can be compared."""

    model_config = ConfigDict(extra="forbid")

    mask_ids: list[str] = Field(min_length=1, max_length=64)
    configs: list[ReconstructionConfigModel] = Field(min_length=2, max_length=8)


class ReconstructionRunResponse(BaseModel):
    id: str
    project_id: str
    source_asset_id: str
    mask_asset_ids: list[str]
    group_id: str | None
    provider: str
    method: str
    model_id: str | None
    config: dict[str, Any]
    status: str
    image_width: int | None
    image_height: int | None
    effective_region: dict[str, int] | None
    masked_pixels: int | None
    output_asset_id: str | None
    result_url: str | None
    created_at: str
    started_at: str | None
    finished_at: str | None
    duration_ms: int | None
    error_code: str | None
    error_message: str | None
    provider_metadata: dict[str, Any]
    diagnostics: dict[str, Any]

    @classmethod
    def from_domain(cls, run: ReconstructionRun) -> "ReconstructionRunResponse":
        region = run.effective_region
        return cls(
            id=run.id,
            project_id=run.project_id,
            source_asset_id=run.source_asset_id,
            mask_asset_ids=run.mask_asset_ids,
            group_id=run.group_id,
            provider=run.provider,
            method=run.method,
            model_id=run.model_id,
            config=run.config,
            status=run.status.value,
            image_width=run.image_width,
            image_height=run.image_height,
            effective_region=(
                {"x": region.x, "y": region.y, "width": region.width, "height": region.height}
                if region
                else None
            ),
            masked_pixels=run.masked_pixels,
            output_asset_id=run.output_asset_id,
            result_url=(
                f"/api/v1/projects/{run.project_id}/assets/{run.output_asset_id}/content"
                if run.output_asset_id
                else None
            ),
            created_at=run.created_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            duration_ms=run.duration_ms,
            error_code=run.error_code,
            error_message=run.error_message,
            provider_metadata=run.provider_metadata,
            diagnostics=run.diagnostics,
        )


class ReconstructionProviderResponse(BaseModel):
    name: str
    methods: list[str]
    model_id: str | None
    installed: bool
    ready: bool
    detail: str | None

    @classmethod
    def from_holder(cls, holder: ReconstructionProviderHolder) -> "ReconstructionProviderResponse":
        status = holder.status()
        return cls(
            name=holder.name,
            methods=list(holder.methods),
            model_id=holder.model_id,
            installed=status.installed,
            ready=status.ready,
            detail=status.detail,
        )
