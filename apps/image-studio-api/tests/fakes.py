from app.providers.ocr.base import (
    OcrConfig,
    ProviderFailedError,
    ProviderResult,
    ProviderUnavailableError,
    RawDetection,
)


class FakeOcrProvider:
    """Deterministic provider: returns canned detections and records its inputs."""

    name = "fake"

    def __init__(self, detections=None, *, error: Exception | None = None, output=None):
        self.detections = detections if detections is not None else []
        self.error = error
        self.output = output  # replaces the whole detections value (to test invalid output)
        self.received_sizes: list[tuple[int, int]] = []
        self.received_configs: list[OcrConfig] = []

    def recognize(self, image, config):
        self.received_sizes.append(image.size)
        self.received_configs.append(config)
        if self.error is not None:
            raise self.error
        detections = self.detections if self.output is None else self.output
        return ProviderResult(detections=detections, model_id="fake-model-1", metadata={"fake": True})


def rect(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


def detection(text, polygon, rec=0.9, det=0.8):
    return RawDetection(
        polygon=polygon, text=text, detection_confidence=det, recognition_confidence=rec
    )


__all__ = [
    "FakeOcrProvider",
    "ProviderFailedError",
    "ProviderUnavailableError",
    "detection",
    "rect",
]


import numpy as np  # noqa: E402

from app.domain.segmentation import Prompts  # noqa: E402
from app.providers.segmentation.base import (  # noqa: E402
    ProviderCapabilities,
    SegmentationConfig,
    SegmentationOutput,
)
from app.providers.segmentation.base import ProviderFailedError as SegFailed  # noqa: E402,F401


class FakeSegmentationProvider:
    """Deterministic provider: selects the prompt box (or a disc around the first point)."""

    name = "fake-seg"
    model_id = "fake-seg-1"

    def __init__(
        self,
        *,
        capabilities: ProviderCapabilities | None = None,
        error: Exception | None = None,
        mask=None,
    ):
        self.capabilities = capabilities or ProviderCapabilities(
            supports_point_prompts=True,
            supports_box_prompt=True,
            supports_soft_mask=False,
            requires_prompt=True,
            max_points=4,
        )
        self.error = error
        self.mask = mask  # replaces the computed mask (to test invalid output)
        self.calls: list[tuple[tuple[int, int], Prompts, str | None]] = []

    def segment(self, image, prompts, config: SegmentationConfig, image_key=None):
        self.calls.append((image.size, prompts, image_key))
        if self.error is not None:
            raise self.error
        width, height = image.size
        if self.mask is not None:
            return SegmentationOutput(mask=self.mask, score=0.5, model_id=self.model_id)
        mask = np.zeros((height, width), dtype=np.uint8)
        if prompts.box is not None:
            box = prompts.box
            mask[int(box.y) : int(box.y + box.height), int(box.x) : int(box.x + box.width)] = 255
        elif prompts.points:
            point = prompts.points[0]
            yy, xx = np.ogrid[:height, :width]
            mask[(xx - point.x) ** 2 + (yy - point.y) ** 2 <= 8**2] = 255
        return SegmentationOutput(mask=mask, score=1.7, model_id=self.model_id, metadata={"fake": 1})


class FakeReconstructionProvider:
    """Fills the masked pixels with a constant colour and records what it was given."""

    model_id = "fake-recon-1"

    def __init__(
        self, name="fake", *, colour=(10, 200, 30), error: Exception | None = None, output=None, fill_all=False
    ):
        self.name = name
        self.methods = ("fill",)
        self.colour = colour
        self.error = error
        self.output = output  # replaces the result (to test invalid output)
        self.fill_all = fill_all  # also repaint the context (like an engine that redraws the crop)
        self.calls = []

    def reconstruct(self, image, mask, region, config):
        import numpy as np

        from app.providers.reconstruction.base import ReconstructionOutput

        self.calls.append((image.shape, mask.shape, region, config))
        if self.error is not None:
            raise self.error
        if self.output is not None:
            return ReconstructionOutput(image=self.output, model_id=self.model_id)
        result = image.copy()
        if self.fill_all:
            result[:] = self.colour
        result[mask > 0] = self.colour
        return ReconstructionOutput(
            image=result,
            model_id=self.model_id,
            metadata={"fake": True},
            diagnostics={"masked_pixels": int((mask > 0).sum())},
        )
