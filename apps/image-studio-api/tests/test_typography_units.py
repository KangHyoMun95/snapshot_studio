import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.processing.font_matching import STRATEGIES, LineObservation, match_fonts
from app.processing.fonts import discover_fonts
from app.processing.text_mask import ExtractionParams, box_polygon, extract_text_mask
from app.processing.text_rendering import (
    BlockPlacement,
    RenderError,
    Shadow,
    TextStyle,
    load_font,
    render_ink,
    render_text_layer,
)
from app.processing.typography import (
    Line,
    analyze_colours,
    detect_lines,
    estimate_alignment,
    estimate_rotation,
    principal_angle,
    rgb_hex,
    rotate_image,
)

BACKGROUND = (40, 90, 170)


def font_of(path, size):
    return ImageFont.truetype(str(path), size)


def mask_for(image, threshold=14.0):
    h, w = image.shape[:2]
    return extract_text_mask(
        image, box_polygon(4, 4, w - 8, h - 8), ExtractionParams(method="color_distance", threshold=threshold)
    ).mask


def scene(font, *, fill=(255, 230, 60), stroke=0, stroke_fill=None, shadow=None, text="Sale 50"):
    image = Image.new("RGB", (420, 130), BACKGROUND)
    draw = ImageDraw.Draw(image)
    if shadow:
        draw.text((26 + shadow[0], 26 + shadow[1]), text, font=font, fill=shadow[2])
    draw.text((26, 26), text, font=font, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)
    return np.array(image)


# --- colours ------------------------------------------------------------------------------


@pytest.fixture
def big_font(font_dir):
    return font_of(font_dir / "DejaVuSans-Bold.ttf", 60)


def test_plain_text_gives_the_fill_colour_without_outline_or_shadow(big_font):
    image = scene(big_font)
    result = analyze_colours(image, mask_for(image))
    assert rgb_hex(result.fill_rgb) == "#ffe63c"
    assert result.stroke_rgb is None and result.shadow is None
    assert result.background_rgb == BACKGROUND


def test_outline_colour_and_width_are_measured(big_font):
    image = scene(big_font, stroke=3, stroke_fill=(20, 20, 40))
    result = analyze_colours(image, mask_for(image))
    assert rgb_hex(result.fill_rgb) == "#ffe63c" and rgb_hex(result.stroke_rgb) == "#141428"
    assert 2.4 <= result.stroke_width_px <= 3.8
    assert result.shadow is None


@pytest.mark.parametrize("threshold", [14.0, None])  # shadow inside the mask, and outside it
def test_a_drop_shadow_is_told_apart_from_an_outline(big_font, threshold):
    image = scene(big_font, shadow=(5, 5, (10, 20, 50)))
    result = analyze_colours(image, mask_for(image, threshold) if threshold else mask_for(image, None))
    assert result.stroke_rgb is None
    assert result.shadow is not None
    assert (result.shadow.dx, result.shadow.dy) == (5.0, 5.0)
    assert rgb_hex(result.shadow.rgb) == "#0a1432"
    assert result.shadow.blur_px <= 1.0  # a crisp shadow


def test_two_text_colours_are_not_mistaken_for_an_outline(big_font):
    image = np.array(Image.new("RGB", (420, 130), BACKGROUND))
    pil = Image.fromarray(image)
    draw = ImageDraw.Draw(pil)
    text = "Sale 50"
    for index, char in enumerate(text):
        draw.text((26 + big_font.getlength(text[:index]), 26), char, font=big_font, fill=[(255, 60, 60), (60, 255, 90)][index % 2])
    image = np.array(pil)
    result = analyze_colours(image, mask_for(image))
    assert result.stroke_rgb is None and result.shadow is None
    assert "multiple_fill_colours" in result.notes and len(result.palette) == 2


def test_an_empty_mask_is_rejected():
    with pytest.raises(ValueError):
        analyze_colours(np.zeros((10, 10, 3), dtype=np.uint8), np.zeros((10, 10), dtype=np.uint8))


# --- rotation, lines, alignment -------------------------------------------------------------


def lines_image(font, texts=("Hello gypsy", "World tall"), spacing=90):
    layer = Image.new("L", (520, 40 + spacing * len(texts)), 0)
    draw = ImageDraw.Draw(layer)
    for index, text in enumerate(texts):
        draw.text((40, 30 + spacing * index), text, font=font, fill=255)
    return layer


@pytest.mark.parametrize("angle", [0, 8, -15, 30])
def test_rotation_is_recovered(big_font, angle):
    layer = lines_image(big_font)
    rotated = np.array(layer.rotate(-angle, expand=True)) > 0
    assert abs(estimate_rotation(rotated.astype(np.uint8) * 255) - angle) <= 0.75
    assert abs(estimate_rotation(rotated.astype(np.uint8) * 255, hint=angle + 4) - angle) <= 0.75


def test_principal_angle_and_elongation_of_a_bar():
    mask = np.zeros((40, 200), dtype=np.uint8)
    mask[18:22, 10:190] = 255
    angle, elongation = principal_angle(mask)
    assert abs(angle) < 1 and elongation > 5


def test_rotation_round_trip_keeps_the_ink():
    mask = np.zeros((50, 120), dtype=np.uint8)
    mask[20:30, 20:100] = 255
    turned, matrix = rotate_image(mask, 20)
    assert turned.shape[0] > 50 and (turned > 0).sum() > 0.9 * (mask > 0).sum()
    back, _ = rotate_image(turned, -20)
    assert abs(int((back > 0).sum()) - int((mask > 0).sum())) < 0.1 * int((mask > 0).sum())


def test_lines_baselines_and_spacing(big_font):
    layer = np.array(lines_image(big_font)) > 0
    lines = detect_lines(layer.astype(np.uint8) * 255)
    assert len(lines) == 2
    first, second = lines
    # "Hello gypsy" has descenders, so its ink goes below the baseline; "World tall" has none
    assert first.y1 - first.baseline > 8
    assert abs(second.y1 - second.baseline) <= 1
    assert detect_lines(np.zeros((20, 20), dtype=np.uint8)) == []


def test_accents_do_not_split_a_line(font_dir):
    font = font_of(font_dir / "DejaVuSans.ttf", 60)
    layer = Image.new("L", (520, 130), 0)
    ImageDraw.Draw(layer).text((20, 30), "Việt Nam ợ", font=font, fill=255)
    assert len(detect_lines(np.array(layer))) == 1


def test_alignment_needs_two_lines():
    lines = [Line(10, 110, 0, 20, 18), Line(10, 70, 30, 50, 48), Line(10, 90, 60, 80, 78)]
    assert estimate_alignment(lines)[0] == "left"
    centred = [Line(50 - w // 2, 50 + w // 2, y, y + 20, y + 18) for w, y in ((100, 0), (60, 30), (80, 60))]
    assert estimate_alignment(centred)[0] == "center"
    right = [Line(110 - w, 110, y, y + 20, y + 18) for w, y in ((100, 0), (60, 30))]
    assert estimate_alignment(right)[0] == "right"
    assert estimate_alignment(lines[:1]) == (None, None)


# --- rendering ------------------------------------------------------------------------------


def test_ink_rendering_is_tight_and_grows_with_size(font_dir):
    path = font_dir / "DejaVuSans.ttf"
    small, large = render_ink("Hello", load_font(path, 0, 24)), render_ink("Hello", load_font(path, 0, 48))
    assert small is not None and large is not None
    assert small[0].any() or small.any(axis=1)[0]  # tight: ink touches the first row
    assert large.shape[0] > 1.8 * small.shape[0]
    assert render_ink("   ", load_font(path, 0, 24)) is None
    spaced = render_ink("Hello", load_font(path, 0, 24), spacing=6.0)
    assert spaced.shape[1] > small.shape[1] + 20


def test_text_layer_has_fill_stroke_and_shadow_in_the_right_places(font_dir):
    style = TextStyle(
        font_dir / "DejaVuSans-Bold.ttf", 0, 48, fill_rgb=(255, 0, 0), stroke_rgb=(0, 0, 255),
        stroke_width_px=3, shadow=Shadow((0, 255, 0), 8, 8, 0.0, 1.0),
    )
    layer = np.array(render_text_layer("Hi", style, (200, 120), BlockPlacement(20, 150, 80)))
    colours = {tuple(px[:3]) for px in layer.reshape(-1, 4) if px[3] == 255}
    assert (255, 0, 0) in colours and (0, 0, 255) in colours and (0, 255, 0) in colours
    assert layer[0, 0, 3] == 0  # transparent elsewhere
    with pytest.raises(RenderError):
        render_text_layer("Hi", style, (0, 10), BlockPlacement(0, 10, 5))
    with pytest.raises(RenderError):
        render_text_layer("Hi", TextStyle(style.font_path, 0, 24, alignment="justify"), (50, 50), BlockPlacement(0, 10, 20))
    with pytest.raises(RenderError):
        load_font(style.font_path, 0, 0.5)


def test_multiline_alignment_moves_lines(font_dir):
    def lefts(alignment):
        style = TextStyle(font_dir / "DejaVuSans.ttf", 0, 30, alignment=alignment, line_height_px=40)
        layer = np.array(render_text_layer("Wide line\nab", style, (300, 120), BlockPlacement(20, 250, 40)))
        second = layer[50:90, :, 3] > 0
        return int(np.flatnonzero(second.any(axis=0))[0])

    assert lefts("left") < lefts("center") < lefts("right")


# --- font matching ---------------------------------------------------------------------------


def observed_line(path, text, size):
    layer = Image.new("L", (900, size * 2), 0)
    ImageDraw.Draw(layer).text((20, 10), text, font=ImageFont.truetype(str(path), size), fill=255)
    mask = np.array(layer) > 127
    rows, cols = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    return mask[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]


@pytest.mark.parametrize("strategy", sorted(STRATEGIES))
def test_the_true_font_ranks_first_with_its_size(font_dir, strategy):
    fonts = discover_fonts([(font_dir, "configured")])
    truth = next(f for f in fonts if f.full_name == "DejaVu Serif Bold")
    observed = observed_line(truth.path, "Hamburgefonts", 52)
    ranked = match_fonts([LineObservation(observed, "Hamburgefonts")], fonts, strategy)
    assert ranked[0].font.id == truth.id
    assert abs(ranked[0].size_px - 52) <= 1.5
    assert ranked[0].score > ranked[1].score and all(0 <= c.score <= 1 for c in ranked)
    assert [c.font.id for c in ranked].count(truth.id) == 1


def test_matching_works_on_large_lines_and_several_lines(font_dir):
    fonts = discover_fonts([(font_dir, "configured")])
    truth = next(f for f in fonts if f.full_name == "DejaVu Sans Bold")
    big = observed_line(truth.path, "Matching", 150)  # taller than the working height
    ranked = match_fonts([LineObservation(big, "Matching")], fonts)
    assert ranked[0].font.id == truth.id and abs(ranked[0].size_px - 150) <= 5
    two = [LineObservation(observed_line(truth.path, t, 40), t) for t in ("Line one", "Line two")]
    assert match_fonts(two, fonts)[0].font.id == truth.id


def test_wrong_input_and_unknown_strategy_are_rejected(font_dir):
    fonts = discover_fonts([(font_dir, "configured")])
    mask = np.ones((10, 30), dtype=bool)
    with pytest.raises(ValueError):
        match_fonts([LineObservation(mask, "x")], fonts, "magic")
    with pytest.raises(ValueError):
        match_fonts([LineObservation(mask, "  ")], fonts)
    with pytest.raises(ValueError):
        match_fonts([], fonts, "iou")
