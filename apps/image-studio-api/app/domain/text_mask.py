"""Text mask domain records. Independent of FastAPI, SQLite, NumPy and OpenCV.

A text mask is a ``Mask`` (see ``app.domain.segmentation``: the pixels live in the asset
with the same id) plus the facts that only text masks have: which region it came from,
how it was made and which parameters were used.

Lineage: the first mask of a region is the *generated* mask (root). Manual edits and
re-refinements are new revisions pointing at the mask they were made from; nothing is
overwritten, so the generated mask stays available ("reset to generated").
"""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from app.domain.segmentation import Mask


class TextMaskOperation(StrEnum):
    GENERATE = "generate"  # extracted from a region (starts a lineage)
    REFINE = "refine"  # morphology applied to an existing mask (new revision)
    EDIT = "edit"  # pixels painted by the user (new revision)
    COMBINE = "combine"  # union/intersection of selected masks (starts a lineage)
    SOFTEN = "soften"  # soft blending mask made from a binary one (separate lineage)


@dataclass(frozen=True)
class TextMaskInfo:
    asset_id: str
    project_id: str
    source_asset_id: str
    root_mask_id: str
    text_region_id: str | None  # None for custom regions and combined masks
    operation: TextMaskOperation
    method: str | None
    parameters: dict[str, Any]
    region_polygon: list[tuple[float, float]] | None  # the geometry actually used
    provider_metadata: dict[str, Any] = field(default_factory=dict)
    source_mask_ids: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class TextMask:
    mask: Mask
    info: TextMaskInfo
