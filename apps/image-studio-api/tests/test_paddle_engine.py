"""Opt-in checks against the real PaddleOCR engine.

Skipped unless IMAGE_STUDIO_RUN_ENGINE_TESTS=1: they need paddleocr installed, the model
files downloaded (about 230 MB on first run) and several seconds of CPU per image.
"""

import difflib
import os

import pytest
from PIL import Image, ImageDraw, ImageFont

from app.providers.ocr.base import OcrConfig

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

pytestmark = pytest.mark.skipif(
    os.environ.get("IMAGE_STUDIO_RUN_ENGINE_TESTS") != "1" or not os.path.exists(FONT),
    reason="set IMAGE_STUDIO_RUN_ENGINE_TESTS=1 to run the real OCR engine tests",
)


@pytest.fixture(scope="module")
def provider():
    from app.providers.ocr.paddle import create_paddle_provider

    return create_paddle_provider()


def sample_image() -> Image.Image:
    font = ImageFont.truetype(FONT, 32)
    image = Image.new("RGB", (900, 420), (250, 250, 245))
    draw = ImageDraw.Draw(image)
    draw.text((40, 40), "Invoice total: 42.50 USD", font=font, fill=(20, 20, 20))
    draw.text((40, 120), "Hello World 2026", font=font, fill=(30, 30, 120))
    layer = Image.new("RGBA", (420, 60), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((5, 5), "Tilted text sample", font=font, fill=(0, 100, 0, 255))
    rotated = layer.rotate(-20, expand=True)
    image.paste(rotated, (430, 230), rotated)
    return image


@pytest.mark.parametrize("language", ["en", "vi"])
def test_real_engine_reads_english_text_and_returns_valid_geometry(provider, language):
    image = sample_image()
    result = provider.recognize(image, OcrConfig(language=language))

    texts = [d.text for d in result.detections]
    best = max(difflib.SequenceMatcher(None, "Invoice total: 42.50 USD", t).ratio() for t in texts)
    assert best > 0.9, texts
    for detection in result.detections:
        assert len(detection.polygon) >= 4
        assert all(0 <= x <= image.width and 0 <= y <= image.height for x, y in detection.polygon)
        assert 0 <= detection.recognition_confidence <= 1
    assert result.model_id
