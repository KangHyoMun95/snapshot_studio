import math

import pytest

from app.processing.geometry import BoundingBox, ResizeTransform
from app.processing.ocr_normalization import normalize_detections
from app.providers.ocr.base import ProviderOutputError, RawDetection

from .fakes import detection, rect

IDENTITY = ResizeTransform(1000, 500, 1000, 500)


def test_regions_are_mapped_to_original_coordinates_and_ordered():
    transform = ResizeTransform(2000, 1000, 1000, 500)  # inference ran at half size
    result = normalize_detections(
        [
            detection("second", rect(10, 100, 50, 10)),
            detection("first", rect(10, 20, 80, 12)),
        ],
        transform,
    )
    assert [r.text for r in result.regions] == ["first", "second"]
    assert [r.reading_order for r in result.regions] == [0, 1]
    first = result.regions[0]
    assert first.polygon == [(20.0, 40.0), (180.0, 40.0), (180.0, 64.0), (20.0, 64.0)]
    assert first.bounding_box == BoundingBox(20, 40, 160, 24)
    assert first.rotation_degrees == pytest.approx(0)
    assert first.detection_confidence == 0.8 and first.recognition_confidence == 0.9
    assert result.warnings == []


def test_text_is_stripped_and_polygon_clipped_to_the_image():
    result = normalize_detections([detection("  hi  ", rect(950, 480, 100, 40))], IDENTITY)
    region = result.regions[0]
    assert region.text == "hi"
    assert region.bounding_box == BoundingBox(950, 480, 50, 20)
    assert all(0 <= x <= 1000 and 0 <= y <= 500 for x, y in region.polygon)


def test_rotated_text_keeps_rotation():
    angle = math.radians(25)
    cos, sin = math.cos(angle), math.sin(angle)
    corners = [(-60, -15), (60, -15), (60, 15), (-60, 15)]
    polygon = [(300 + x * cos - y * sin, 200 + x * sin + y * cos) for x, y in corners]
    region = normalize_detections([detection("tilted", polygon)], IDENTITY).regions[0]
    assert region.rotation_degrees == pytest.approx(25, abs=1e-6)


@pytest.mark.parametrize(
    "bad",
    [
        RawDetection(polygon=rect(0, 0, 10, 10), text=""),
        RawDetection(polygon=rect(0, 0, 10, 10), text="   "),
        RawDetection(polygon=rect(0, 0, 10, 10), text=123),
        RawDetection(polygon=[(0, 0), (1, 1)], text="x"),
        RawDetection(polygon=[(0, 0), (5, 0), (math.nan, 5)], text="x"),
        RawDetection(polygon=rect(2000, 2000, 10, 10), text="outside"),
        RawDetection(polygon=rect(0, 0, 10, 10), text="x", recognition_confidence=1.5),
        RawDetection(polygon=rect(0, 0, 10, 10), text="x", detection_confidence="high"),
        RawDetection(polygon=rect(0, 0, 10, 10), text="x", recognition_confidence=math.nan),
        "not a detection",
        None,
    ],
)
def test_invalid_detections_are_dropped_with_a_warning_and_others_survive(bad):
    result = normalize_detections([detection("ok", rect(10, 10, 50, 10)), bad], IDENTITY)
    assert [r.text for r in result.regions] == ["ok"]
    assert len(result.warnings) == 1 and "Detection 1 was dropped" in result.warnings[0]


@pytest.mark.parametrize("output", [None, "text", {"a": 1}, (1, 2)])
def test_invalid_overall_output_is_an_error(output):
    with pytest.raises(ProviderOutputError):
        normalize_detections(output, IDENTITY)


def test_empty_output_is_valid():
    result = normalize_detections([], IDENTITY)
    assert result.regions == [] and result.warnings == []
