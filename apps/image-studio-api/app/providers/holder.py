import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Generic, TypeVar

P = TypeVar("P")


class ProviderHolder(Generic[P]):
    """Creates a provider on first use and serializes its use (engines are heavy and
    generally not thread-safe)."""

    def __init__(self, name: str, factory: Callable[[], P]) -> None:
        self.name = name
        self._factory = factory
        self._provider: P | None = None
        self._lock = threading.Lock()

    @contextmanager
    def acquire(self) -> Iterator[P]:
        with self._lock:
            if self._provider is None:
                self._provider = self._factory()
            yield self._provider
