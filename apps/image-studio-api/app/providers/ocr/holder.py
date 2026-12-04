import threading
from collections.abc import Callable

from PIL import Image

from app.providers.ocr.base import OcrConfig, OcrProvider, ProviderResult


class OcrProviderHolder:
    """Creates the provider on first use and serializes inference.

    Engines load large models and are generally not thread-safe, so one provider
    instance is shared and used by one run at a time.
    """

    def __init__(self, name: str, factory: Callable[[], OcrProvider]) -> None:
        self.name = name
        self._factory = factory
        self._provider: OcrProvider | None = None
        self._lock = threading.Lock()

    def recognize(self, image: Image.Image, config: OcrConfig) -> ProviderResult:
        with self._lock:
            if self._provider is None:
                self._provider = self._factory()
            return self._provider.recognize(image, config)


def holder_for(provider: OcrProvider) -> OcrProviderHolder:
    return OcrProviderHolder(provider.name, lambda: provider)
