"""Segmentation domain records. Independent of FastAPI, SQLite, NumPy and engines.

Mask format (documented contract, see docs/architecture.md):

* single channel, 8 bit, stored as lossless PNG, exactly the pixel size of the
  EXIF-oriented source image;
* binary masks: ``0`` = excluded (background), ``255`` = selected (foreground); no other
  value is allowed;
* soft masks (``MaskKind.SOFT``) hold coverage in ``0..255`` and are never mixed with
  binary masks. No provider produces them yet.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from app.domain.ocr import OcrRunStatus as RunStatus  # same lifecycle: queued/running/...

EXCLUDED = 0
SELECTED = 255


class MaskKind(StrEnum):
    BINARY = "binary"
    SOFT = "soft"


class MaskOrigin(StrEnum):
    PROVIDER = "provider"
    USER_EDIT = "user_edit"


@dataclass(frozen=True)
class PointPrompt:
    """A click in original-image pixels. ``foreground`` False marks background."""

    x: float
    y: float
    foreground: bool


@dataclass(frozen=True)
class BoxPrompt:
    """Half-open box in original-image pixels: [x, x + width) x [y, y + height)."""

    x: float
    y: float
    width: float
    height: float


@dataclass(frozen=True)
class Prompts:
    points: tuple[PointPrompt, ...] = ()
    box: BoxPrompt | None = None

    @property
    def is_empty(self) -> bool:
        return not self.points and self.box is None


@dataclass(frozen=True)
class SegmentationRun:
    id: str
    project_id: str
    source_asset_id: str
    provider: str
    model_id: str | None
    prompts: Prompts
    config: dict[str, Any]
    status: RunStatus
    created_at: str
    image_width: int | None = None
    image_height: int | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    mask_count: int = 0


@dataclass(frozen=True)
class Mask:
    """Mask metadata. The pixels live in the asset with the same id."""

    asset_id: str
    project_id: str
    source_asset_id: str
    run_id: str | None
    parent_mask_id: str | None  # previous revision; None for the provider's first mask
    kind: MaskKind
    origin: MaskOrigin
    width: int
    height: int
    selected_pixels: int
    score: float | None
    created_at: str
    revision: int = 0
    provenance: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Derivation:
    """How a derived (non-mask) asset was produced."""

    asset_id: str
    operation: str
    source_asset_id: str
    mask_asset_id: str | None
    parameters: dict[str, Any]
    created_at: str
