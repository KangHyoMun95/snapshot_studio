import math

import pytest

from app.processing.geometry import (
    BoundingBox,
    GeometryError,
    ResizeTransform,
    clip_polygon,
    inference_size,
    normalize_polygon,
    polygon_bounding_box,
    reading_order,
    rotation_degrees,
    signed_area,
)

RECT = [(10, 20), (110, 20), (110, 50), (10, 50)]  # tl, tr, br, bl


def test_upright_quad_is_unchanged_and_clockwise_on_screen():
    polygon = normalize_polygon(RECT)
    assert polygon == [(10.0, 20.0), (110.0, 20.0), (110.0, 50.0), (10.0, 50.0)]
    assert signed_area(polygon) > 0


@pytest.mark.parametrize("shift", range(4))
def test_start_vertex_is_normalized_for_any_rotation_of_the_input(shift):
    rotated = RECT[shift:] + RECT[:shift]
    assert normalize_polygon(rotated)[0] == (10.0, 20.0)


def test_counter_clockwise_input_is_reversed():
    polygon = normalize_polygon(list(reversed(RECT)))
    assert polygon == [(10.0, 20.0), (110.0, 20.0), (110.0, 50.0), (10.0, 50.0)]


def test_repeated_and_closing_points_are_removed():
    closed = [*RECT, RECT[0]]
    doubled = [RECT[0], RECT[0], *RECT[1:]]
    assert len(normalize_polygon(closed)) == 4
    assert len(normalize_polygon(doubled)) == 4


@pytest.mark.parametrize(
    "bad",
    [
        None,
        "abc",
        [(0, 0), (1, 1)],  # too few
        [(0, 0), (1, 1), (2, 2)],  # collinear, zero area
        [(0, 0), (1, 0), (1, "x")],
        [(0, 0), (1, 0), (math.nan, 1)],
        [(0, 0), (1, 0), (math.inf, 1)],
        [(0, 0), (1, 0), (1, 1, 1)],
        [(0, 0), (1, 0), (True, 1)],
        [(5, 5), (5, 5), (5, 5), (5, 5)],
    ],
)
def test_invalid_polygons_are_rejected(bad):
    with pytest.raises(GeometryError):
        normalize_polygon(bad)


def test_bounding_box_is_half_open_and_covers_the_polygon():
    polygon = [(10.2, 20.7), (110.5, 20.7), (110.5, 50.1), (10.2, 50.1)]
    assert polygon_bounding_box(polygon, 500, 500) == BoundingBox(10, 20, 101, 31)


def test_integer_polygon_gives_exact_box():
    assert polygon_bounding_box([(10, 20), (110, 20), (110, 50), (10, 50)], 500, 500) == BoundingBox(
        10, 20, 100, 30
    )


def test_bounding_box_is_clipped_to_the_image():
    polygon = [(-20, -10), (60, -10), (60, 40), (-20, 40)]
    assert polygon_bounding_box(polygon, 50, 30) == BoundingBox(0, 0, 50, 30)


def test_polygon_fully_outside_the_image_is_rejected():
    with pytest.raises(GeometryError):
        polygon_bounding_box([(600, 600), (700, 600), (700, 700)], 500, 500)


def test_clip_polygon_clamps_vertices():
    assert clip_polygon([(-5, 3), (120, 40)], 100, 30) == [(0.0, 3.0), (100.0, 30.0)]


def rotated_rect(cx, cy, w, h, degrees):
    """Corners tl, tr, br, bl of a w x h rectangle rotated clockwise on screen."""
    angle = math.radians(degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    corners = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
    return [(cx + x * cos - y * sin, cy + x * sin + y * cos) for x, y in corners]


@pytest.mark.parametrize("degrees", [0, 10, 30, 45, -20, -45, 80])
def test_rotation_is_recovered_for_rotated_text(degrees):
    polygon = normalize_polygon(rotated_rect(200, 200, 120, 30, degrees))
    assert rotation_degrees(polygon) == pytest.approx(degrees, abs=1e-6)


def test_rotated_text_bounding_box_encloses_all_corners():
    polygon = normalize_polygon(rotated_rect(200, 200, 120, 30, 30))
    box = polygon_bounding_box(polygon, 1000, 1000)
    for x, y in polygon:
        assert box.x <= x <= box.x + box.width
        assert box.y <= y <= box.y + box.height
    # The axis-aligned box of text rotated by 30 degrees is taller than the 30px text height.
    assert box.height > 30


def test_rotation_is_folded_into_half_open_range():
    upside_down = normalize_polygon(rotated_rect(100, 100, 80, 20, 170))
    assert -90 < rotation_degrees(upside_down) <= 90


def test_resize_transform_round_trip_and_scale():
    transform = ResizeTransform(4000, 2000, 2000, 1000)
    assert transform.scale_x == 2.0 and transform.scale_y == 2.0
    points = [(10.0, 20.0), (300.0, 400.0)]
    assert transform.to_original(points) == [(20.0, 40.0), (600.0, 800.0)]
    assert transform.to_inference(transform.to_original(points)) == points


def test_resize_transform_supports_non_uniform_rounding():
    transform = ResizeTransform(1001, 500, 500, 250)
    assert transform.scale_x == pytest.approx(2.002)
    assert transform.to_original([(500.0, 250.0)])[0] == pytest.approx((1001.0, 500.0))


def test_inference_size_only_shrinks_large_images():
    assert inference_size(800, 600, 2048) == (800, 600)
    assert inference_size(4096, 2048, 2048) == (2048, 1024)
    assert inference_size(1000, 4000, 2000) == (500, 2000)
    assert inference_size(1, 5000, 100) == (1, 100)


def test_reading_order_groups_lines_then_sorts_left_to_right():
    boxes = [
        BoundingBox(200, 100, 80, 20),  # line 2, right
        BoundingBox(10, 12, 60, 20),  # line 1, left
        BoundingBox(10, 100, 80, 20),  # line 2, left
        BoundingBox(120, 8, 60, 20),  # line 1, right (slightly higher)
    ]
    assert reading_order(boxes) == [1, 3, 2, 0]


def test_reading_order_handles_empty_and_single():
    assert reading_order([]) == []
    assert reading_order([BoundingBox(0, 0, 1, 1)]) == [0]
