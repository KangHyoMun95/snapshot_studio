"""Typography analysis domain. Independent of FastAPI, SQLite, NumPy and OpenCV.

An analysis keeps three layers apart, because an estimate must never pass for a fact:

* ``properties``: what the algorithms measured or guessed, each with a status, a confidence
  and its evidence;
* ``candidates``: ranked font candidates (a similarity ranking, not an identification);
* ``overrides``: values the user typed or confirmed. They win over the estimate and are
  reported with status ``user_confirmed``; the estimate underneath is kept.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from app.domain.ocr import OcrRunStatus as RunStatus  # same lifecycle: queued/running/...

__all__ = [
    "ANALYSIS_VERSION",
    "PROPERTY_NAMES",
    "PropertyStatus",
    "RunStatus",
    "TypographyAnalysis",
    "TypographyProperty",
]

ANALYSIS_VERSION = 1


class PropertyStatus(StrEnum):
    OBSERVED = "observed"  # measured directly from pixels or geometry
    ESTIMATED = "estimated"  # inferred by an algorithm with assumptions
    CANDIDATE = "candidate"  # the best-ranked option of a similarity search
    USER_CONFIRMED = "user_confirmed"  # set by the user


# Every property an analysis reports (and a user may override).
PROPERTY_NAMES = (
    "font_ref",
    "font_family",
    "font_weight",
    "font_style",
    "font_size_px",
    "letter_spacing_px",
    "line_height_px",
    "text_alignment",
    "rotation_deg",
    "fill_color",
    "fill_opacity",
    "stroke_color",
    "stroke_width_px",
    "shadow_color",
    "shadow_offset_x",
    "shadow_offset_y",
    "shadow_blur_px",
    "shadow_opacity",
)


@dataclass(frozen=True)
class TypographyProperty:
    value: Any  # ``None`` = looked for and not found (e.g. no outline), or not observable
    status: PropertyStatus
    confidence: float | None = None  # 0..1 when meaningful
    evidence: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class TypographyAnalysis:
    id: str
    project_id: str
    source_asset_id: str
    text_region_id: str | None
    mask_asset_id: str | None  # the text mask revision the analysis is based on
    text: str  # the text the font candidates were rendered with
    status: RunStatus
    analysis_version: int
    config: dict[str, Any]
    created_at: str
    properties: dict[str, TypographyProperty] = field(default_factory=dict)
    candidates: list[dict[str, Any]] = field(default_factory=list)
    observations: dict[str, Any] = field(default_factory=dict)
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    overrides: dict[str, Any] = field(default_factory=dict)
    confirmed_at: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    error_code: str | None = None
    error_message: str | None = None
