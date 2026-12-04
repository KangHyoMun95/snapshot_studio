from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.domain.typography import TypographyAnalysis, TypographyProperty
from app.processing.fonts import FontRecord


class AnalysisCreate(BaseModel):
    """Analyse the text under one text mask revision of an image."""

    model_config = ConfigDict(extra="forbid")

    mask_id: str
    text_region_id: str | None = None
    text: str | None = Field(None, max_length=500)  # overrides the region's text
    max_candidates: int = Field(8, ge=1, le=30)
    refine: int = Field(16, ge=1, le=40)  # how many top fonts get the bounded parameter search
    strategy: Literal["iou", "edge", "chamfer", "combined"] = "edge"


class OverridesUpdate(BaseModel):
    """Property name -> new value, or ``null`` to drop the override and return to the
    estimate. Values are validated per property."""

    model_config = ConfigDict(extra="forbid")

    overrides: dict[str, Any] = Field(min_length=1, max_length=30)


class ConfirmUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirmed: bool


class PropertyModel(BaseModel):
    value: Any
    status: Literal["observed", "estimated", "candidate", "user_confirmed"]
    confidence: float | None
    evidence: dict[str, Any]

    @classmethod
    def from_domain(cls, prop: TypographyProperty) -> "PropertyModel":
        return cls(value=prop.value, status=prop.status.value, confidence=prop.confidence, evidence=prop.evidence)


class AnalysisResponse(BaseModel):
    """``estimated`` holds the algorithms' output untouched; ``effective`` applies the user's
    overrides (status ``user_confirmed``). ``candidates`` is a similarity ranking of local
    fonts, not an identification."""

    id: str
    project_id: str
    source_asset_id: str
    text_region_id: str | None
    mask_asset_id: str | None
    text: str
    status: str
    analysis_version: int
    config: dict[str, Any]
    estimated: dict[str, PropertyModel]
    effective: dict[str, PropertyModel]
    overrides: dict[str, Any]
    candidates: list[dict[str, Any]]
    observations: dict[str, Any]
    provider_metadata: dict[str, Any]
    confirmed_at: str | None
    created_at: str
    started_at: str | None
    finished_at: str | None
    duration_ms: int | None
    error_code: str | None
    error_message: str | None
    crop: dict[str, int] | None

    @classmethod
    def from_domain(
        cls, analysis: TypographyAnalysis, effective: dict[str, TypographyProperty]
    ) -> "AnalysisResponse":
        crop = analysis.observations.get("crop")
        # ``layout`` is internal rendering data; it is not part of the public contract.
        observations = {k: v for k, v in analysis.observations.items() if k != "layout"}
        return cls(
            id=analysis.id,
            project_id=analysis.project_id,
            source_asset_id=analysis.source_asset_id,
            text_region_id=analysis.text_region_id,
            mask_asset_id=analysis.mask_asset_id,
            text=analysis.text,
            status=analysis.status.value,
            analysis_version=analysis.analysis_version,
            config=analysis.config,
            estimated={k: PropertyModel.from_domain(v) for k, v in analysis.properties.items()},
            effective={k: PropertyModel.from_domain(v) for k, v in effective.items()},
            overrides=analysis.overrides,
            candidates=analysis.candidates,
            observations=observations,
            provider_metadata=analysis.provider_metadata,
            confirmed_at=analysis.confirmed_at,
            created_at=analysis.created_at,
            started_at=analysis.started_at,
            finished_at=analysis.finished_at,
            duration_ms=analysis.duration_ms,
            error_code=analysis.error_code,
            error_message=analysis.error_message,
            crop=(
                {"x": crop[0], "y": crop[1], "width": crop[2], "height": crop[3]} if crop else None
            ),
        )


class FontResponse(BaseModel):
    """A font available to the analysis. The file path stays on the server."""

    id: str
    family: str
    style: str
    full_name: str
    weight: int
    italic: bool
    source: str  # system | configured | user
    license: str | None  # the font's own license text, when it has one
    license_url: str | None
    license_note: str | None  # what the user said about an uploaded font
    size_bytes: int

    @classmethod
    def from_domain(cls, font: FontRecord, license_note: str | None = None) -> "FontResponse":
        return cls(
            id=font.id,
            family=font.family,
            style=font.style,
            full_name=font.full_name,
            weight=font.weight,
            italic=font.italic,
            source=font.source,
            license=(font.license or None) and font.license[:600],
            license_url=font.license_url,
            license_note=license_note,
            size_bytes=font.size_bytes,
        )
