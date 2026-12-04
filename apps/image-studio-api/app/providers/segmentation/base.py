"""Replaceable segmentation provider contract.

Providers declare what they support in ``ProviderCapabilities``; the service rejects
prompts a provider cannot use instead of silently ignoring or emulating them.
"""

from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np
from PIL import Image

from app.domain.segmentation import Prompts


class ProviderUnavailableError(RuntimeError):
    """The engine or its model files are not installed or cannot be loaded."""


class ProviderFailedError(RuntimeError):
    """The engine raised while processing an image."""


class ProviderOutputError(ValueError):
    """The engine returned data that does not match the contract."""


@dataclass(frozen=True)
class ProviderCapabilities:
    supports_point_prompts: bool
    supports_box_prompt: bool
    supports_soft_mask: bool
    requires_prompt: bool
    max_points: int


@dataclass(frozen=True)
class SegmentationConfig:
    """Processing parameters stored with the run. Providers add their own keys later."""

    mask_threshold: float = 0.0


@dataclass(frozen=True)
class SegmentationOutput:
    """``mask`` is height x width, dtype uint8, values 0/255 (binary providers)."""

    mask: Any
    score: float | None = None
    model_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


class SegmentationProvider(Protocol):
    name: str
    capabilities: ProviderCapabilities

    def segment(
        self,
        image: Image.Image,
        prompts: Prompts,
        config: SegmentationConfig,
        image_key: str | None = None,
    ) -> SegmentationOutput:
        """Segment an RGB ``image``; prompt coordinates are in its pixels.

        ``image_key`` identifies the image content so an engine may reuse an expensive
        per-image computation between calls.
        """
        ...


def as_binary_mask(mask: Any, width: int, height: int) -> np.ndarray:
    """Validate a provider mask; raises ``ProviderOutputError`` unless it is a binary
    uint8 array of exactly ``height x width`` with values only 0 and 255."""
    if not isinstance(mask, np.ndarray) or mask.dtype != np.uint8 or mask.ndim != 2:
        raise ProviderOutputError("Mask must be a 2-D uint8 array")
    if mask.shape != (height, width):
        raise ProviderOutputError(
            f"Mask is {mask.shape[1]}x{mask.shape[0]}, expected {width}x{height}"
        )
    if not np.isin(mask, (0, 255)).all():
        raise ProviderOutputError("A binary mask may only contain 0 and 255")
    return mask
