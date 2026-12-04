"""Text rendering with Pillow: ink masks for font matching and a styled text layer for
comparison with the source.

Conventions: pixels, origin top-left, y down. Positive rotation turns clockwise on screen.
Font size is the em size in pixels (what CSS ``font-size`` and Konva ``fontSize`` mean).
Letter spacing is added after every character; a spacing below 0.6 px uses Pillow's
native layout (kerning and ligatures), anything else draws character by character, which
loses kerning. Pillow has no variable-font weight API, so weights are separate font files.
"""

import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

NATIVE_SPACING_LIMIT = 0.6
MAX_FONT_SIZE = 2000.0


class RenderError(ValueError):
    pass


@dataclass(frozen=True)
class Shadow:
    rgb: tuple[int, int, int]
    dx: float
    dy: float
    blur_px: float = 0.0  # Gaussian sigma
    opacity: float = 1.0


@dataclass(frozen=True)
class TextStyle:
    font_path: Path
    face_index: int
    size_px: float
    letter_spacing_px: float = 0.0
    line_height_px: float | None = None  # distance between baselines; None = 1.2 x size
    alignment: str = "left"  # left | center | right
    fill_rgb: tuple[int, int, int] = (0, 0, 0)
    fill_opacity: float = 1.0
    stroke_rgb: tuple[int, int, int] | None = None
    stroke_width_px: float = 0.0
    shadow: Shadow | None = None
    rotation_deg: float = 0.0


@lru_cache(maxsize=256)
def _load(path: str, face_index: int, size: float) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(path, size=size, index=face_index)
    except (OSError, ValueError) as error:
        raise RenderError(f"The font cannot be loaded: {error}") from error


def load_font(path: Path, face_index: int, size_px: float) -> ImageFont.FreeTypeFont:
    if not math.isfinite(size_px) or not 1.0 <= size_px <= MAX_FONT_SIZE:
        raise RenderError(f"Font size must be in 1..{MAX_FONT_SIZE:.0f}")
    return _load(str(path), face_index, round(float(size_px), 2))


def line_width(font: ImageFont.FreeTypeFont, text: str, spacing: float) -> float:
    if abs(spacing) < NATIVE_SPACING_LIMIT:
        return float(font.getlength(text))
    return sum(font.getlength(char) for char in text) + spacing * max(len(text) - 1, 0)


def _draw_line(
    draw: ImageDraw.ImageDraw,
    x: float,
    baseline: float,
    text: str,
    font: ImageFont.FreeTypeFont,
    spacing: float,
    fill: int | tuple[int, ...],
    stroke_width: float = 0.0,
) -> None:
    stroke = max(int(round(stroke_width)), 0)
    if abs(spacing) < NATIVE_SPACING_LIMIT:
        draw.text((x, baseline), text, font=font, fill=fill, anchor="ls", stroke_width=stroke,
                  stroke_fill=fill)
        return
    cursor = x
    for char in text:
        draw.text((cursor, baseline), char, font=font, fill=fill, anchor="ls",
                  stroke_width=stroke, stroke_fill=fill)
        cursor += font.getlength(char) + spacing


def render_ink(text: str, font: ImageFont.FreeTypeFont, spacing: float = 0.0) -> np.ndarray | None:
    """Tight boolean mask of the ink of one line of text; ``None`` when nothing is drawn."""
    if not text.strip():
        return None
    width = line_width(font, text, spacing)
    ascent, descent = font.getmetrics()
    pad = 4
    image = Image.new("L", (int(math.ceil(width)) + 2 * pad + int(font.size), ascent + descent + 2 * pad), 0)
    _draw_line(ImageDraw.Draw(image), pad, pad + ascent, text, font, spacing, 255)
    array = np.array(image) > 127
    rows, columns = np.flatnonzero(array.any(axis=1)), np.flatnonzero(array.any(axis=0))
    if rows.size == 0:
        return None
    return array[rows[0] : rows[-1] + 1, columns[0] : columns[-1] + 1]


@dataclass(frozen=True)
class BlockPlacement:
    """Where the text block sits in the (unrotated) canvas frame."""

    left: float  # x of the block's left edge
    width: float  # width of the block, used for centre / right alignment
    first_baseline: float  # y of the first line's baseline


def render_text_layer(
    text: str, style: TextStyle, size: tuple[int, int], placement: BlockPlacement
) -> Image.Image:
    """RGBA image of ``size`` (width, height) with the styled text; transparent elsewhere.

    Layers, bottom to top: shadow, stroke, fill. The whole layer is rotated about the
    centre of the block by ``style.rotation_deg``.
    """
    width, height = size
    if width <= 0 or height <= 0 or width * height > 64_000_000:
        raise RenderError("Invalid canvas size")
    if style.alignment not in ("left", "center", "right"):
        raise RenderError(f"Unknown alignment: {style.alignment}")
    font = load_font(style.font_path, style.face_index, style.size_px)
    lines = text.split("\n")
    line_height = style.line_height_px if style.line_height_px else 1.2 * style.size_px

    def lines_mask(stroke: float) -> Image.Image:
        mask = Image.new("L", (width, height), 0)
        draw = ImageDraw.Draw(mask)
        for index, line in enumerate(lines):
            if not line:
                continue
            advance = line_width(font, line, style.letter_spacing_px)
            if style.alignment == "left":
                x = placement.left
            elif style.alignment == "center":
                x = placement.left + (placement.width - advance) / 2
            else:
                x = placement.left + placement.width - advance
            _draw_line(draw, x, placement.first_baseline + index * line_height, line, font,
                       style.letter_spacing_px, 255, stroke)
        return mask

    layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    fill_mask = lines_mask(0.0)
    stroked = lines_mask(style.stroke_width_px) if style.stroke_width_px >= 0.5 else None
    if style.shadow is not None:
        base = stroked or fill_mask
        shifted = Image.new("L", (width, height), 0)
        shifted.paste(base, (int(round(style.shadow.dx)), int(round(style.shadow.dy))))
        if style.shadow.blur_px > 0:
            blurred = cv2.GaussianBlur(np.array(shifted), (0, 0), style.shadow.blur_px)
            shifted = Image.fromarray(blurred, "L")
        alpha = shifted.point(lambda v: int(v * min(max(style.shadow.opacity, 0.0), 1.0)))
        layer.paste(Image.new("RGBA", (width, height), style.shadow.rgb + (255,)), mask=alpha)
    if stroked is not None and style.stroke_rgb is not None:
        layer.paste(Image.new("RGBA", (width, height), style.stroke_rgb + (255,)), mask=stroked)
    opacity = min(max(style.fill_opacity, 0.0), 1.0)
    layer.paste(
        Image.new("RGBA", (width, height), style.fill_rgb + (255,)),
        mask=fill_mask.point(lambda v: int(v * opacity)),
    )
    if style.rotation_deg:
        centre = (
            placement.left + placement.width / 2,
            placement.first_baseline + (len(lines) - 1) * line_height / 2 - style.size_px * 0.3,
        )
        layer = layer.rotate(-style.rotation_deg, resample=Image.BICUBIC, center=centre)
    return layer
