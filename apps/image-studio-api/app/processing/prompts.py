"""Validation of user prompts against the image and the provider's capabilities."""

import math
from typing import Any

from app.domain.segmentation import BoxPrompt, PointPrompt, Prompts
from app.providers.segmentation.base import ProviderCapabilities


class PromptError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _number(value: Any, what: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise PromptError("invalid_prompt", f"{what} must be a finite number")
    return float(value)


def validate_prompts(
    points: list[dict[str, Any]],
    box: dict[str, Any] | None,
    width: int,
    height: int,
    capabilities: ProviderCapabilities,
) -> Prompts:
    """Check prompts (original-image pixels) and reject anything the provider cannot use."""
    if points and not capabilities.supports_point_prompts:
        raise PromptError("prompt_unsupported", "This provider does not support point prompts")
    if box is not None and not capabilities.supports_box_prompt:
        raise PromptError("prompt_unsupported", "This provider does not support box prompts")
    if len(points) > capabilities.max_points:
        raise PromptError(
            "too_many_points", f"At most {capabilities.max_points} points are supported"
        )

    validated_points = []
    for point in points:
        x, y = _number(point["x"], "Point x"), _number(point["y"], "Point y")
        if not (0 <= x <= width and 0 <= y <= height):
            raise PromptError("prompt_out_of_bounds", "Points must lie inside the image")
        validated_points.append(PointPrompt(x, y, bool(point["foreground"])))

    validated_box = None
    if box is not None:
        bx, by = _number(box["x"], "Box x"), _number(box["y"], "Box y")
        bw, bh = _number(box["width"], "Box width"), _number(box["height"], "Box height")
        if bw <= 0 or bh <= 0:
            raise PromptError("invalid_prompt", "The box must have a positive width and height")
        if bx < 0 or by < 0 or bx + bw > width or by + bh > height:
            raise PromptError("prompt_out_of_bounds", "The box must lie inside the image")
        validated_box = BoxPrompt(bx, by, bw, bh)

    prompts = Prompts(tuple(validated_points), validated_box)
    if prompts.is_empty and capabilities.requires_prompt:
        raise PromptError("prompt_required", "Add at least one point or a box")
    return prompts
