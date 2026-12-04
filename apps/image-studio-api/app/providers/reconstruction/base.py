"""Replaceable reconstruction (inpainting) provider contract.

A provider fills the masked pixels of an image crop. It never sees the whole image or
the database: the service crops a processing region around the mask, calls the provider
and composites the result back (see ``app.processing.reconstruction``).
"""

from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np

from app.processing.geometry import BoundingBox


class ProviderUnavailableError(RuntimeError):
    """The engine or its model files are not installed or cannot be loaded."""


class ProviderFailedError(RuntimeError):
    """The engine raised while processing an image."""


class ProviderOutputError(ValueError):
    """The engine returned data that does not match the contract."""


@dataclass(frozen=True)
class ReconstructionConfig:
    """Parameters stored with the run.

    ``provider`` and ``method`` choose the engine; the rest is shared pipeline behaviour
    except ``inpaint_radius``, which only the OpenCV Telea / Navier-Stokes methods use.
    """

    provider: str = "opencv"
    method: str = "telea"
    inpaint_radius: int = 3
    mask_expand_px: int = 2  # grow the mask to cover anti-aliasing halos before filling
    region_padding_px: int = 48  # context around the mask given to the provider
    feather_px: float = 0.0  # 0 = hard composite: pixels outside the mask stay identical


@dataclass(frozen=True)
class ReconstructionOutput:
    """``image`` is the crop's height x width x 3, dtype uint8."""

    image: Any
    model_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    diagnostics: dict[str, Any] = field(default_factory=dict)


class ReconstructionProvider(Protocol):
    name: str
    methods: tuple[str, ...]

    def reconstruct(
        self,
        image: np.ndarray,
        mask: np.ndarray,
        region: BoundingBox,
        config: ReconstructionConfig,
    ) -> ReconstructionOutput:
        """Fill the pixels where ``mask == 255`` of the RGB crop ``image`` (``region`` is
        where the crop sits in the full image, for diagnostics only). Pixels where the mask
        is 0 are known context and must be left as they are."""
        ...


def as_rgb_crop(image: Any, height: int, width: int) -> np.ndarray:
    """Validate a provider result; raises ``ProviderOutputError`` unless it is uint8
    ``height x width x 3``."""
    if not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.ndim != 3:
        raise ProviderOutputError("The result must be a 3-D uint8 array")
    if image.shape != (height, width, 3):
        raise ProviderOutputError(
            f"The result is {image.shape[1]}x{image.shape[0]}x{image.shape[2] if image.ndim == 3 else '?'},"
            f" expected {width}x{height}x3"
        )
    return image
