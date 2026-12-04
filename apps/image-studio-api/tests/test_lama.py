"""LaMa adapter: download verification (offline, always run) and the real engine
(opt-in: IMAGE_STUDIO_RUN_ENGINE_TESTS=1; needs the [sam] extra and the ~208 MB model)."""

import hashlib
import os
import urllib.error
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest

from app.processing.geometry import BoundingBox
from app.providers.reconstruction import lama
from app.providers.reconstruction.base import ProviderUnavailableError, ReconstructionConfig

PAYLOAD = b"fake lama bytes"
MODEL = lama.ModelFile("fake.onnx", len(PAYLOAD), hashlib.sha256(PAYLOAD).hexdigest())


class FakeResponse(BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def test_pinned_model_description():
    assert lama.MODEL.name == "lama_fp32.onnx" and lama.MODEL.size == 208_044_816
    assert len(lama.MODEL.sha256) == 64 and lama._REVISION in lama._BASE_URL


def test_download_is_verified_and_cached(tmp_path, monkeypatch):
    calls = []

    def fake_urlopen(url, timeout):
        calls.append(url)
        return FakeResponse(PAYLOAD)

    monkeypatch.setattr(lama.urllib.request, "urlopen", fake_urlopen)
    path = lama.ensure_model_file(tmp_path, MODEL)
    assert path.read_bytes() == PAYLOAD and calls[0].endswith("/fake.onnx")
    lama.ensure_model_file(tmp_path, MODEL)
    assert len(calls) == 1  # the verified local copy is reused


def test_corrupt_download_is_rejected_and_leaves_no_files(tmp_path, monkeypatch):
    monkeypatch.setattr(
        lama.urllib.request, "urlopen", lambda url, timeout: FakeResponse(b"tampered bytes")
    )
    with pytest.raises(ProviderUnavailableError):
        lama.ensure_model_file(tmp_path, MODEL)
    assert list(tmp_path.iterdir()) == []


def test_network_failure_is_reported_as_unavailable(tmp_path, monkeypatch):
    def broken(url, timeout):
        raise urllib.error.URLError("offline")

    monkeypatch.setattr(lama.urllib.request, "urlopen", broken)
    with pytest.raises(ProviderUnavailableError):
        lama.ensure_model_file(tmp_path, MODEL)


def test_status_reports_missing_model(tmp_path):
    installed, ready, detail = lama.provider_status(tmp_path)
    if installed:
        assert not ready and "208 MB" in (detail or "")


real = pytest.mark.skipif(
    os.environ.get("IMAGE_STUDIO_RUN_ENGINE_TESTS") != "1",
    reason="set IMAGE_STUDIO_RUN_ENGINE_TESTS=1 to run the real LaMa engine tests",
)


@real
@pytest.mark.parametrize("size", [(160, 300), (700, 900)])  # padded, and scaled down
def test_real_lama_fills_a_gradient(size):
    models = Path(os.environ.get("IMAGE_STUDIO_MODELS_DIR", "data/image-studio/models"))
    provider = lama.create_provider(models)
    height, width = size
    ramp = np.linspace(40, 220, width, dtype=np.float32)
    clean = np.dstack([np.tile(ramp, (height, 1))] * 3).astype(np.uint8)
    mask = np.zeros((height, width), dtype=np.uint8)
    mask[height // 2 - 10 : height // 2 + 10, width // 4 : 3 * width // 4] = 255
    damaged = clean.copy()
    damaged[mask > 0] = 0
    output = provider.reconstruct(damaged, mask, BoundingBox(0, 0, width, height), ReconstructionConfig(provider="lama", method="lama"))
    assert output.image.shape == clean.shape and output.image.dtype == np.uint8
    assert np.abs(output.image[mask > 0].astype(int) - clean[mask > 0].astype(int)).mean() < 12
    assert output.diagnostics["downscaled"] == (max(size) > 512)
