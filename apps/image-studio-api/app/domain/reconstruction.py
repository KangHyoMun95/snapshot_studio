"""Reconstruction (text removal) domain records. Independent of FastAPI, SQLite, NumPy
and engines.

A run takes a source asset and one or more binary masks (mask revision ids), fills the
masked pixels with an estimate of the hidden background and stores the result as a new
``reconstruction`` asset. The estimate is never ground truth.
"""

from dataclasses import dataclass, field
from typing import Any

from app.domain.ocr import OcrRunStatus as RunStatus  # same lifecycle: queued/running/...
from app.processing.geometry import BoundingBox

__all__ = ["ReconstructionRun", "RunStatus"]


@dataclass(frozen=True)
class ReconstructionRun:
    id: str
    project_id: str
    source_asset_id: str
    mask_asset_ids: list[str]  # the mask revisions that were combined (union)
    provider: str
    method: str
    model_id: str | None
    config: dict[str, Any]
    status: RunStatus
    created_at: str
    group_id: str | None = None  # runs started together for comparison share it
    image_width: int | None = None
    image_height: int | None = None
    effective_region: BoundingBox | None = None  # crop given to the provider
    masked_pixels: int | None = None  # pixels filled (after mask expansion)
    output_asset_id: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    diagnostics: dict[str, Any] = field(default_factory=dict)
