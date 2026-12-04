"""Pure 2-D geometry for text regions.

Conventions (see AGENTS.md section 8): coordinates are pixels of the original
image, origin at the top-left, x to the right and y downwards. Bounding boxes are
``x, y, width, height`` and half-open: the left/top edge is included, the
right/bottom edge is excluded, so a box covers ``[x, x + width) x [y, y + height)``.
"""

import math
from dataclasses import dataclass

Point = tuple[float, float]
Polygon = list[Point]


class GeometryError(ValueError):
    pass


@dataclass(frozen=True)
class BoundingBox:
    x: int
    y: int
    width: int
    height: int


def validate_polygon(points: object) -> Polygon:
    """Return ``points`` as a list of finite (x, y) float tuples with at least 3 vertices."""
    if not isinstance(points, (list, tuple)) or len(points) < 3:
        raise GeometryError("A polygon needs at least 3 points")
    cleaned: Polygon = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise GeometryError("Each polygon point must be an [x, y] pair")
        x, y = point
        if isinstance(x, bool) or isinstance(y, bool):
            raise GeometryError("Polygon coordinates must be numbers")
        try:
            fx, fy = float(x), float(y)
        except (TypeError, ValueError) as error:
            raise GeometryError("Polygon coordinates must be numbers") from error
        if not (math.isfinite(fx) and math.isfinite(fy)):
            raise GeometryError("Polygon coordinates must be finite")
        cleaned.append((fx, fy))
    return cleaned


def signed_area(points: Polygon) -> float:
    """Shoelace area. In image coordinates (y down) a positive value is clockwise on screen."""
    total = 0.0
    for index, (x1, y1) in enumerate(points):
        x2, y2 = points[(index + 1) % len(points)]
        total += x1 * y2 - x2 * y1
    return total / 2


def normalize_polygon(points: object) -> Polygon:
    """Validate, drop repeated vertices, make clockwise on screen, start at the top-left vertex.

    For an upright quadrilateral the result is top-left, top-right, bottom-right,
    bottom-left. For rotated quadrilaterals the first vertex is the one closest to the
    top-left corner of the polygon's axis-aligned box, so the first edge follows the
    text baseline direction for text rotated by less than 90 degrees.
    """
    polygon = validate_polygon(points)
    deduplicated: Polygon = []
    for point in polygon:
        if not deduplicated or point != deduplicated[-1]:
            deduplicated.append(point)
    if len(deduplicated) > 1 and deduplicated[0] == deduplicated[-1]:
        deduplicated.pop()
    if len(deduplicated) < 3:
        raise GeometryError("A polygon needs at least 3 distinct points")
    if signed_area(deduplicated) == 0:
        raise GeometryError("A polygon must have a non-zero area")
    if signed_area(deduplicated) < 0:
        deduplicated.reverse()

    min_x = min(x for x, _ in deduplicated)
    min_y = min(y for _, y in deduplicated)
    start = min(
        range(len(deduplicated)),
        key=lambda i: (deduplicated[i][0] - min_x) ** 2 + (deduplicated[i][1] - min_y) ** 2,
    )
    return deduplicated[start:] + deduplicated[:start]


def clip_polygon(points: Polygon, width: int, height: int) -> Polygon:
    """Clamp every vertex into ``[0, width] x [0, height]``."""
    return [(min(max(x, 0.0), float(width)), min(max(y, 0.0), float(height))) for x, y in points]


def polygon_bounding_box(points: Polygon, width: int, height: int) -> BoundingBox:
    """Smallest integer half-open box containing the polygon, clipped to the image.

    ``floor`` of the minimum and ``ceil`` of the maximum guarantee the box covers
    every pixel the polygon touches. Raises if nothing of the polygon is inside the image.
    """
    min_x = max(math.floor(min(x for x, _ in points)), 0)
    min_y = max(math.floor(min(y for _, y in points)), 0)
    max_x = min(math.ceil(max(x for x, _ in points)), width)
    max_y = min(math.ceil(max(y for _, y in points)), height)
    if max_x <= min_x or max_y <= min_y:
        raise GeometryError("The polygon lies outside the image")
    return BoundingBox(min_x, min_y, max_x - min_x, max_y - min_y)


def rotation_degrees(points: Polygon) -> float:
    """Direction of the text baseline in degrees, in ``(-90, 90]``.

    For quadrilaterals the baseline is the longer of the first two edges; for other
    polygons it is the first edge. Positive angles rotate clockwise on screen. Edge
    geometry cannot tell text rotated by ``a`` from text rotated by ``a + 180``
    (upside down), so the angle is folded into ``(-90, 90]``. Near-square boxes and
    single characters have no reliable baseline.
    """
    (x1, y1), (x2, y2) = points[0], points[1]
    if len(points) == 4:
        (x3, y3) = points[2]
        if math.hypot(x3 - x2, y3 - y2) > math.hypot(x2 - x1, y2 - y1):
            x1, y1, x2, y2 = x2, y2, x3, y3
    angle = math.degrees(math.atan2(y2 - y1, x2 - x1))
    if angle > 90:
        angle -= 180
    elif angle <= -90:
        angle += 180
    return angle


@dataclass(frozen=True)
class ResizeTransform:
    """Maps between an image and a resized copy of it that was used for inference."""

    original_width: int
    original_height: int
    inference_width: int
    inference_height: int

    @property
    def scale_x(self) -> float:
        return self.original_width / self.inference_width

    @property
    def scale_y(self) -> float:
        return self.original_height / self.inference_height

    def to_original(self, points: Polygon) -> Polygon:
        return [(x * self.scale_x, y * self.scale_y) for x, y in points]

    def to_inference(self, points: Polygon) -> Polygon:
        return [(x / self.scale_x, y / self.scale_y) for x, y in points]


def inference_size(width: int, height: int, max_side: int) -> tuple[int, int]:
    """Size of the inference copy: unchanged unless the longest side exceeds ``max_side``."""
    longest = max(width, height)
    if longest <= max_side:
        return width, height
    factor = max_side / longest
    return max(1, round(width * factor)), max(1, round(height * factor))


def reading_order(boxes: list[BoundingBox]) -> list[int]:
    """Indices of ``boxes`` in reading order: top to bottom, left to right within a line.

    Boxes belong to the same line when their vertical centres differ by less than half
    of the smaller box height. Limitation: multi-column layouts are read row by row
    across columns, and vertical or strongly rotated text is not handled specially.
    """
    remaining = sorted(range(len(boxes)), key=lambda i: (boxes[i].y, boxes[i].x))
    ordered: list[int] = []
    while remaining:
        first = remaining[0]
        anchor = boxes[first]
        line = [
            i
            for i in remaining
            if abs(_center_y(boxes[i]) - _center_y(anchor)) < min(boxes[i].height, anchor.height) / 2
        ]
        line.sort(key=lambda i: boxes[i].x)
        ordered.extend(line)
        remaining = [i for i in remaining if i not in line]
    return ordered


def _center_y(box: BoundingBox) -> float:
    return box.y + box.height / 2
