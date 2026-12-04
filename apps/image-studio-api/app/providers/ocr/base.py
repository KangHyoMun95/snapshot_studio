"""Replaceable OCR provider contract.

A provider receives an RGB image and returns detections in the pixel coordinates of
that image. Resizing for inference, clipping, ordering and validation happen outside
the provider, so engine-specific code stays small.
"""

from dataclasses import dataclass, field
from typing import Any, Protocol

from PIL import Image


class ProviderUnavailableError(RuntimeError):
    """The engine or its model files are not installed or cannot be loaded."""


class ProviderFailedError(RuntimeError):
    """The engine raised while processing an image."""


class ProviderOutputError(ValueError):
    """The engine returned data that does not match the contract."""


@dataclass(frozen=True)
class OcrConfig:
    language: str = "vi"
    max_inference_side: int = 2048


@dataclass(frozen=True)
class RawDetection:
    """One detection as reported by an engine, before validation.

    ``polygon`` is a sequence of (x, y) points in the coordinates of the image that was
    passed to ``recognize``. Confidences are in [0, 1] when available.
    """

    polygon: Any
    text: Any
    detection_confidence: Any = None
    recognition_confidence: Any = None
    language: str | None = None


@dataclass(frozen=True)
class ProviderResult:
    detections: Any  # expected: list[RawDetection]; validated by normalization
    model_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


class OcrProvider(Protocol):
    name: str

    def recognize(self, image: Image.Image, config: OcrConfig) -> ProviderResult: ...
