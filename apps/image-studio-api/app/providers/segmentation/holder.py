from collections.abc import Callable
from dataclasses import dataclass

from app.providers.holder import ProviderHolder
from app.providers.segmentation.base import ProviderCapabilities, SegmentationProvider


@dataclass(frozen=True)
class ProviderStatus:
    """What can be said about a provider without loading it."""

    installed: bool
    ready: bool  # installed and all model files are present locally
    detail: str | None = None


class SegmentationProviderHolder(ProviderHolder[SegmentationProvider]):
    def __init__(
        self,
        name: str,
        capabilities: ProviderCapabilities,
        factory: Callable[[], SegmentationProvider],
        status: Callable[[], ProviderStatus],
        model_id: str | None = None,
    ) -> None:
        super().__init__(name, factory)
        self.capabilities = capabilities
        self.model_id = model_id
        self._status = status

    def status(self) -> ProviderStatus:
        return self._status()


def holder_for_provider(provider: SegmentationProvider) -> SegmentationProviderHolder:
    return SegmentationProviderHolder(
        provider.name,
        provider.capabilities,
        lambda: provider,
        lambda: ProviderStatus(installed=True, ready=True),
        getattr(provider, "model_id", None),
    )
