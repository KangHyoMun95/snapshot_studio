import math

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.processing.geometry import GeometryError
from app.processing.text_mask import (
    ExtractionParams,
    RefineParams,
    TextMaskError,
    box_polygon,
    combine_masks,
    ensure_binary,
    extract_text_mask,
    rasterize_polygon,
    refine_mask,
    rotated_box_polygon,
    soften,
)

FONT = ImageFont.load_default(size=44)
TEXT = "Hello 42"


def render(background, fill, size=(360, 110), origin=(20, 20), offset=(0, 0)):
    """RGB array with text, the exact text pixels, and the text box (x, y, w, h)."""
    image = Image.new("RGB", size, tuple(background) if np.ndim(background) == 1 else (0, 0, 0))
    if np.ndim(background) != 1:
        image = Image.fromarray(background)
    layer = Image.new("L", size, 0)
    position = (origin[0] + offset[0], origin[1] + offset[1])
    ImageDraw.Draw(image).text(position, TEXT, font=FONT, fill=fill)
    ImageDraw.Draw(layer).text(position, TEXT, font=FONT, fill=255)
    left, top, right, bottom = FONT.getbbox(TEXT)
    box = (position[0] + left, position[1] + top, right - left, bottom - top)
    return np.array(image), np.array(layer) > 127, box


def iou(mask, truth):
    selected = mask > 0
    union = (selected | truth).sum()
    return (selected & truth).sum() / union if union else 1.0


def box_region(box, grow=3):
    x, y, w, h = box
    return box_polygon(x - grow, y - grow, w + 2 * grow, h + 2 * grow)


# --- polygon rasterization ---------------------------------------------------------------


def test_axis_aligned_box_covers_exactly_the_pixels_whose_centre_is_inside():
    mask = rasterize_polygon(box_polygon(10, 20, 5, 3), 40, 40)
    ys, xs = np.nonzero(mask)
    assert (xs.min(), xs.max(), ys.min(), ys.max()) == (10, 14, 20, 22)
    assert (mask > 0).sum() == 15  # half-open: x in [10, 15), y in [20, 23)


def test_fractional_box_edges_follow_pixel_centres():
    # Pixel 10 has its centre at 10.5, so a box starting at 10.6 starts at pixel 11.
    mask = rasterize_polygon(box_polygon(10.6, 0, 4, 1), 20, 1)
    assert np.nonzero(mask[0])[0].tolist() == [11, 12, 13, 14]


def test_rasterization_honours_the_crop_origin_and_clips():
    mask = rasterize_polygon(box_polygon(100, 50, 10, 10), 6, 6, origin=(98, 48))
    ys, xs = np.nonzero(mask)
    assert (xs.min(), ys.min()) == (2, 2) and (mask > 0).sum() == 16  # clipped to 4x4
    assert not rasterize_polygon(box_polygon(500, 500, 10, 10), 20, 20).any()


def test_rotated_polygon_area_matches_the_rotated_rectangle():
    polygon = rotated_box_polygon(50, 50, 40, 12, 30)
    mask = rasterize_polygon(polygon, 100, 100)
    assert abs((mask > 0).sum() - 40 * 12) <= 12  # edge pixels only
    # Rotation really happened: the box's own bounding rectangle would be much larger.
    ys, xs = np.nonzero(mask)
    assert (xs.max() - xs.min()) < 40 * math.cos(math.radians(30)) + 12 * math.sin(math.radians(30)) + 2


def test_non_positive_boxes_are_rejected():
    with pytest.raises(GeometryError):
        box_polygon(0, 0, 0, 5)
    with pytest.raises(GeometryError):
        rotated_box_polygon(0, 0, 5, -1, 10)


# --- extraction --------------------------------------------------------------------------


@pytest.mark.parametrize("method", ["color_distance", "local_contrast", "adaptive_threshold"])
def test_dark_text_on_plain_background_is_separated_from_its_box(method):
    image, truth, box = render((235, 235, 225), (30, 30, 40))
    result = extract_text_mask(image, box_region(box), ExtractionParams(method=method))
    assert result.mask.shape == image.shape[:2]
    assert set(np.unique(result.mask)) <= {0, 255}
    assert iou(result.mask, truth) > 0.85
    x, y, w, h = box
    assert (result.mask > 0).sum() < 0.6 * w * h  # text pixels, not the whole box


def test_light_text_on_dark_background():
    image, truth, box = render((25, 40, 70), (250, 250, 250))
    result = extract_text_mask(image, box_region(box), ExtractionParams())
    assert iou(result.mask, truth) > 0.9


def test_local_contrast_follows_a_gradient_that_defeats_a_single_background_colour():
    ramp = np.clip((np.arange(360) - 15) / 170, 0, 1)[None, :, None]  # ramps across the text
    gradient = np.broadcast_to(
        np.array([30, 60, 160]) + (np.array([240, 200, 80]) - np.array([30, 60, 160])) * ramp,
        (110, 360, 3),
    ).astype(np.uint8)
    image, truth, box = render(gradient.copy(), (255, 255, 255))
    local = extract_text_mask(image, box_region(box), ExtractionParams(method="local_contrast"))
    single = extract_text_mask(image, box_region(box), ExtractionParams(method="color_distance"))
    assert iou(local.mask, truth) > 0.9
    assert iou(single.mask, truth) < 0.6


def test_multicoloured_text_is_fully_selected():
    base = np.full((110, 360, 3), 245, dtype=np.uint8)
    image, truth, box = render(base, (0, 0, 0))
    # recolour the letters in thirds
    colours = [(200, 30, 30), (30, 150, 40), (30, 60, 200)]
    x, _, w, _ = box
    for index, colour in enumerate(colours):
        columns = slice(int(x + w * index / 3), int(x + w * (index + 1) / 3))
        part = truth[:, columns]
        image[:, columns][part] = colour
    result = extract_text_mask(image, box_region(box), ExtractionParams())
    assert iou(result.mask, truth) > 0.9


def test_text_outside_the_region_is_not_selected():
    image, truth, box = render((235, 235, 225), (30, 30, 40))
    half = (box[0] - 3, box[1] - 3, box[2] // 2, box[3] + 6)
    result = extract_text_mask(image, box_polygon(*half), ExtractionParams(padding_px=0))
    columns = np.nonzero(result.mask.any(axis=0))[0]
    assert columns.min() >= half[0] and columns.max() < half[0] + half[2]
    assert result.mask.any()


def test_region_crop_is_mapped_back_to_original_coordinates():
    image = np.full((400, 600, 3), 235, dtype=np.uint8)
    patch, truth_patch, box = render((235, 235, 225), (30, 30, 40))
    ox, oy = 170, 230
    image[oy : oy + 110, ox : ox + 360] = patch
    truth = np.zeros(image.shape[:2], dtype=bool)
    truth[oy : oy + 110, ox : ox + 360] = truth_patch
    polygon = box_region((box[0] + ox, box[1] + oy, box[2], box[3]))

    result = extract_text_mask(image, polygon, ExtractionParams())
    assert result.mask.shape == (400, 600)
    assert iou(result.mask, truth) > 0.9
    rows, columns = np.nonzero(result.mask)
    assert rows.min() >= oy and columns.min() >= ox  # nothing outside the region's neighbourhood
    left, top, width, height = result.info["crop"]
    assert (left, top) != (0, 0) and width < 600 and height < 400


def test_rotated_region_is_extracted_with_its_own_geometry():
    background = Image.new("RGB", (360, 220), (235, 235, 225))
    layer = Image.new("L", (360, 220), 0)
    for target in (background, layer):
        text = Image.new("RGBA", (260, 70), (0, 0, 0, 0))
        ImageDraw.Draw(text).text((8, 8), TEXT, font=FONT, fill=(30, 30, 40, 255) if target is background else (255,) * 4)
        rotated = text.rotate(-20, expand=True, resample=Image.BICUBIC)
        target.paste(rotated, (40, 40), rotated)
    image, truth = np.array(background), np.array(layer) > 127
    left, top, right, bottom = FONT.getbbox(TEXT)
    centre_in_text = (8 + (left + right) / 2, 8 + (top + bottom) / 2)
    # the 260x70 patch rotates around its centre; expand=True moves it to (40, 40)
    rad = math.radians(20)
    dx, dy = centre_in_text[0] - 130, centre_in_text[1] - 35
    patch_w = 260 * math.cos(rad) + 70 * math.sin(rad)
    patch_h = 260 * math.sin(rad) + 70 * math.cos(rad)
    cx = 40 + patch_w / 2 + dx * math.cos(rad) - dy * math.sin(rad)
    cy = 40 + patch_h / 2 + dx * math.sin(rad) + dy * math.cos(rad)
    polygon = rotated_box_polygon(cx, cy, right - left + 8, bottom - top + 8, 20)

    result = extract_text_mask(image, polygon, ExtractionParams())
    assert iou(result.mask, truth) > 0.85


def test_low_contrast_text_is_reported_not_invented():
    image, truth, box = render((200, 200, 200), (196, 196, 196))
    result = extract_text_mask(image, box_region(box), ExtractionParams())
    assert not result.mask.any()
    assert "low_contrast" in result.info["warnings"]
    assert "no_text_pixels_found" in result.info["warnings"]


def test_a_lower_threshold_includes_outline_and_shadow():
    base = np.full((110, 360, 3), (40, 90, 170), dtype=np.uint8)
    pil = Image.fromarray(base)
    truth_layer = Image.new("L", pil.size, 0)
    draw = ImageDraw.Draw(pil)
    truth_draw = ImageDraw.Draw(truth_layer)
    draw.text((25, 25), TEXT, font=FONT, fill=(15, 30, 70))  # shadow
    truth_draw.text((25, 25), TEXT, font=FONT, fill=255)
    draw.text((20, 20), TEXT, font=FONT, fill=(255, 220, 40), stroke_width=3, stroke_fill=(20, 20, 20))
    truth_draw.text((20, 20), TEXT, font=FONT, fill=255, stroke_width=3)
    image, truth = np.array(pil), np.array(truth_layer) > 127
    left, top, right, bottom = FONT.getbbox(TEXT)
    polygon = box_polygon(20 + left - 4, 20 + top - 4, right - left + 14, bottom - top + 14)

    automatic = extract_text_mask(image, polygon, ExtractionParams(method="color_distance"))
    inclusive = extract_text_mask(
        image, polygon, ExtractionParams(method="color_distance", threshold=15.0)
    )
    assert (inclusive.mask > 0).sum() > (automatic.mask > 0).sum()
    assert iou(inclusive.mask, truth) > 0.9
    assert iou(inclusive.mask, truth) > iou(automatic.mask, truth) + 0.05


def test_region_outside_the_image_is_rejected_and_partial_overlap_is_clipped():
    image = np.full((50, 50, 3), 230, dtype=np.uint8)
    with pytest.raises(GeometryError):
        extract_text_mask(image, box_polygon(200, 200, 10, 10), ExtractionParams())
    partial = extract_text_mask(image, box_polygon(40, 40, 30, 30), ExtractionParams())
    assert partial.mask.shape == (50, 50)


def test_invalid_parameters_are_rejected():
    image = np.full((20, 20, 3), 230, dtype=np.uint8)
    polygon = box_polygon(2, 2, 10, 10)
    for params in (
        ExtractionParams(method="magic"),
        ExtractionParams(padding_px=-1),
        ExtractionParams(min_contrast=float("nan")),
        ExtractionParams(threshold=-3),
        ExtractionParams(window_px=2),
        ExtractionParams(refine=RefineParams(dilate_px=999)),
        ExtractionParams(refine=RefineParams(min_component_area=-1)),
    ):
        with pytest.raises(TextMaskError):
            extract_text_mask(image, polygon, params)


def test_parameters_are_serializable_for_provenance():
    params = ExtractionParams(refine=RefineParams(dilate_px=1)).to_dict()
    assert params["method"] == "local_contrast" and params["refine"]["dilate_px"] == 1


# --- refinement --------------------------------------------------------------------------


def blank(h=30, w=30):
    return np.zeros((h, w), dtype=np.uint8)


def test_dilation_and_erosion_change_the_area_symmetrically():
    mask = blank()
    mask[10:15, 10:15] = 255  # 5x5
    grown = refine_mask(mask, RefineParams(dilate_px=1))
    assert (grown > 0).sum() > 25 and grown[9, 12] == 255 and grown[12, 9] == 255
    shrunk = refine_mask(mask, RefineParams(erode_px=1))
    assert (shrunk > 0).sum() == 9  # 3x3 core
    assert set(np.unique(grown)) <= {0, 255} and set(np.unique(shrunk)) <= {0, 255}
    assert (mask > 0).sum() == 25  # the input array is not modified


def test_opening_removes_specks_and_closing_fills_small_gaps():
    mask = blank()
    mask[5:15, 5:15] = 255
    mask[25, 25] = 255
    assert refine_mask(mask, RefineParams(open_px=1))[25, 25] == 0
    assert refine_mask(mask, RefineParams(open_px=1))[10, 10] == 255
    gap = blank()
    gap[10:20, 5:14] = 255
    gap[10:20, 16:25] = 255  # a 2 px wide gap
    assert gap[15, 14] == 0
    assert refine_mask(gap, RefineParams(close_px=2))[15, 14] == 255


def test_component_filter_drops_only_small_components():
    mask = blank()
    mask[2:12, 2:12] = 255  # 100 px
    mask[20:22, 20:22] = 255  # 4 px
    out = refine_mask(mask, RefineParams(min_component_area=10))
    assert out[5, 5] == 255 and out[20, 20] == 0
    kept = refine_mask(mask, RefineParams(min_component_area=0))
    assert kept[20, 20] == 255


def test_hole_filling_respects_size_and_the_image_edge():
    mask = blank()
    mask[5:20, 5:20] = 255
    mask[10:12, 10:12] = 0  # 4 px hole
    mask[14:18, 14:18] = 0  # 16 px hole
    out = refine_mask(mask, RefineParams(fill_holes_max_area=5))
    assert out[10, 10] == 255 and out[15, 15] == 0
    assert refine_mask(mask, RefineParams(fill_holes_max_area=0))[10, 10] == 0
    # background that reaches the image edge is not a hole
    open_shape = blank()
    open_shape[0:10, 0:10] = 255
    open_shape[2:5, 2:5] = 0
    open_shape[2:5, 0:2] = 0  # the hole is connected to the left edge
    assert refine_mask(open_shape, RefineParams(fill_holes_max_area=100))[3, 3] == 0


def test_expansion_may_leave_the_region_but_other_steps_stay_inside():
    image = np.full((60, 120, 3), 235, dtype=np.uint8)
    image[20:40, 40:80] = (30, 30, 40)  # a solid 40x20 block
    polygon = box_polygon(40, 20, 40, 20)
    # Padding 4 widens the region to 48x28, so its border ring is background.
    base = {"method": "color_distance", "padding_px": 4, "threshold": 5.0}

    plain = extract_text_mask(image, polygon, ExtractionParams(**base))
    assert (plain.mask > 0).sum() == 40 * 20
    dilated = extract_text_mask(image, polygon, ExtractionParams(**base, refine=RefineParams(dilate_px=3)))
    assert dilated.mask[17, 60] == 255 and dilated.mask[16, 60] == 0  # grew 3 px, inside the region
    expanded = extract_text_mask(image, polygon, ExtractionParams(**base, refine=RefineParams(expand_px=6)))
    # Region top edge is at y = 16; expansion grows 6 px, so it ends at y = 14.
    assert expanded.mask[14, 60] == 255 and expanded.mask[13, 60] == 0


def test_refinement_requires_a_binary_mask():
    soft = blank()
    soft[5, 5] = 128
    with pytest.raises(ValueError):
        refine_mask(soft, RefineParams())
    with pytest.raises(ValueError):
        ensure_binary(np.zeros((3, 3), dtype=np.int32))


# --- binary and soft semantics -----------------------------------------------------------


def test_soft_mask_is_a_separate_blurred_copy_of_the_binary_mask():
    binary = blank(40, 40)
    binary[15:25, 15:25] = 255
    before = binary.copy()
    soft = soften(binary, 2.0)
    assert np.array_equal(binary, before)  # the binary mask is untouched
    values = set(np.unique(soft))
    assert len(values) > 2 and soft.dtype == np.uint8  # intermediate coverage exists
    assert soft[20, 20] > 240 and soft[0, 0] == 0
    assert 0 < soft[15, 20] < 255  # the edge is partial coverage
    assert np.array_equal(soften(binary, 0), binary)
    with pytest.raises(TextMaskError):
        soften(binary, -1)
    with pytest.raises(ValueError):
        soften(soft, 1.0)  # a soft mask is not accepted where a binary one is required


def test_combine_masks_union_and_intersection():
    first, second = blank(10, 10), blank(10, 10)
    first[:, :6] = 255
    second[:, 4:] = 255
    union = combine_masks([first, second])
    inter = combine_masks([first, second], "intersection")
    assert (union > 0).all() and np.nonzero(inter.any(axis=0))[0].tolist() == [4, 5]
    with pytest.raises(ValueError):
        combine_masks([first, blank(5, 5)])
    with pytest.raises(ValueError):
        combine_masks([])
    with pytest.raises(ValueError):
        combine_masks([first, second], "xor")
