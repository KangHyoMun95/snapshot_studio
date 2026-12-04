from collections.abc import Callable
from dataclasses import dataclass

from app.providers.holder import ProviderHolder
from app.providers.reconstruction.base import ReconstructionProvider


@dataclass(frozen=True)
class ProviderStatus:
    installed: bool
    ready: bool  # installed and all model files are present locally
    detail: str | None = None


class ReconstructionProviderHolder(ProviderHolder[ReconstructionProvider]):
    def __init__(
        self,
        name: str,
        methods: tuple[str, ...],
        factory: Callable[[], ReconstructionProvider],
        status: Callable[[], ProviderStatus],
        model_id: str | None = None,
        description: str = "",
    ) -> None:
        super().__init__(name, factory)
        self.methods = methods
        self.model_id = model_id
        self.description = description
        self._status = status

    def status(self) -> ProviderStatus:
        return self._status()


def holder_for_provider(provider: ReconstructionProvider) -> ReconstructionProviderHolder:
    return ReconstructionProviderHolder(
        provider.name,
        tuple(provider.methods),
        lambda: provider,
        lambda: ProviderStatus(installed=True, ready=True),
        getattr(provider, "model_id", None),
    )


class ReconstructionRegistry:
    """The providers a run may choose from, by name."""

    def __init__(self, holders: list[ReconstructionProviderHolder]) -> None:
        self._holders = {holder.name: holder for holder in holders}

    def get(self, name: str) -> ReconstructionProviderHolder | None:
        return self._holders.get(name)

    def all(self) -> list[ReconstructionProviderHolder]:
        return list(self._holders.values())
