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
