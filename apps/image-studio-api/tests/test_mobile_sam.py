"""MobileSAM adapter: download verification (offline, always run) and the real engine
(opt-in: IMAGE_STUDIO_RUN_ENGINE_TESTS=1; needs the [sam] extra and downloads ~45 MB)."""

import hashlib
import os
import urllib.error
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from app.domain.segmentation import BoxPrompt, PointPrompt, Prompts
from app.providers.segmentation import mobile_sam
from app.providers.segmentation.base import (
    ProviderFailedError,
    ProviderUnavailableError,
    SegmentationConfig,
)

PAYLOAD = b"fake model bytes"
MODEL = mobile_sam.ModelFile("fake.onnx", len(PAYLOAD), hashlib.sha256(PAYLOAD).hexdigest())


class FakeResponse(BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def test_download_is_verified_and_cached(tmp_path, monkeypatch):
    calls = []

    def fake_urlopen(url, timeout):
        calls.append(url)
        return FakeResponse(PAYLOAD)

    monkeypatch.setattr(mobile_sam.urllib.request, "urlopen", fake_urlopen)
    path = mobile_sam.ensure_model_file(tmp_path, MODEL)
    assert path.read_bytes() == PAYLOAD and calls[0].endswith("/fake.onnx")
    assert "0d3b403339b4674a82493d5e97964dd78089ddc8" in calls[0]  # pinned revision
    mobile_sam.ensure_model_file(tmp_path, MODEL)
    assert len(calls) == 1  # a verified local copy is not downloaded again
    assert [p.name for p in tmp_path.iterdir()] == ["fake.onnx"]


def test_corrupt_download_is_rejected_and_leaves_no_files(tmp_path, monkeypatch):
    monkeypatch.setattr(
        mobile_sam.urllib.request, "urlopen", lambda url, timeout: FakeResponse(b"tampered bytes")
    )
    with pytest.raises(ProviderUnavailableError, match="pinned"):
        mobile_sam.ensure_model_file(tmp_path, MODEL)
    assert list(tmp_path.iterdir()) == []


def test_corrupt_local_file_is_replaced(tmp_path, monkeypatch):
    (tmp_path / "fake.onnx").write_bytes(b"x" * len(PAYLOAD))  # same size, wrong content
    monkeypatch.setattr(
        mobile_sam.urllib.request, "urlopen", lambda url, timeout: FakeResponse(PAYLOAD)
    )
    assert mobile_sam.ensure_model_file(tmp_path, MODEL).read_bytes() == PAYLOAD


def test_network_failure_is_reported_as_unavailable(tmp_path, monkeypatch):
    def broken(url, timeout):
        raise urllib.error.URLError("offline")

    monkeypatch.setattr(mobile_sam.urllib.request, "urlopen", broken)
    with pytest.raises(ProviderUnavailableError, match="network"):
        mobile_sam.ensure_model_file(tmp_path, MODEL)
    assert list(tmp_path.iterdir()) == []


def test_status_reports_missing_models_without_loading(tmp_path):
    status = mobile_sam.provider_status(tmp_path)
    assert status.installed is True and status.ready is False and "45 MB" in status.detail


def test_capabilities_are_declared_honestly():
    caps = mobile_sam.CAPABILITIES
    assert caps.supports_point_prompts and caps.supports_box_prompt
    assert not caps.supports_soft_mask and caps.requires_prompt


# --- real engine ---------------------------------------------------------------

real = pytest.mark.skipif(
    os.environ.get("IMAGE_STUDIO_RUN_ENGINE_TESTS") != "1",
    reason="set IMAGE_STUDIO_RUN_ENGINE_TESTS=1 to run the real MobileSAM engine tests",
)


@pytest.fixture(scope="module")
def provider():
    models = Path(os.environ.get("IMAGE_STUDIO_MODELS_DIR", "data/image-studio/models"))
    return mobile_sam.create_provider(models)


def synthetic_image():
    rng = np.random.default_rng(1)
    background = (rng.integers(180, 230, (480, 640, 1)) * np.ones((1, 1, 3))).astype(np.uint8)
    image = Image.fromarray(background)
    draw = ImageDraw.Draw(image)
    draw.ellipse((200, 120, 380, 300), fill=(200, 30, 30))
    draw.rectangle((450, 260, 580, 400), fill=(30, 60, 200))
    return image


def iou(a, b):
    return (a & b).sum() / max((a | b).sum(), 1)


@real
def test_real_engine_segments_by_box_and_by_points(provider):
    image = synthetic_image()
    yy, xx = np.ogrid[:480, :640]
    disc = ((xx - 290) ** 2 + (yy - 210) ** 2) <= 90**2
    square = np.zeros((480, 640), bool)
    square[260:401, 450:581] = True

    by_box = provider.segment(
        image, Prompts(box=BoxPrompt(190, 110, 200, 200)), SegmentationConfig(), image_key="k"
    )
    assert by_box.mask.shape == (480, 640) and set(np.unique(by_box.mask)) <= {0, 255}
    assert iou(by_box.mask == 255, disc) > 0.9

    by_points = provider.segment(
        image,
        Prompts(points=(PointPrompt(515, 330, True), PointPrompt(290, 210, False))),
        SegmentationConfig(),
        image_key="k",  # embedding is reused
    )
    assert iou(by_points.mask == 255, square) > 0.9
    assert iou(by_points.mask == 255, disc) < 0.05  # the background point excludes the disc


@real
def test_real_engine_requires_a_prompt(provider):
    with pytest.raises(ProviderFailedError):
        provider.segment(synthetic_image(), Prompts(), SegmentationConfig())
