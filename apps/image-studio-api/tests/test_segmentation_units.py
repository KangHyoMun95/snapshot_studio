from io import BytesIO

import numpy as np
import pytest
from PIL import Image

from app.processing.compositing import apply_mask_as_alpha
from app.processing.masks import (
    MaskRejectedError,
    count_selected,
    decode_mask_png,
    decode_uploaded_binary_mask,
    encode_mask_png,
)
from app.processing.prompts import PromptError, validate_prompts
from app.providers.segmentation.base import (
    ProviderCapabilities,
    ProviderOutputError,
    as_binary_mask,
)

CAPS = ProviderCapabilities(True, True, False, True, 3)


def png(image: Image.Image) -> bytes:
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def sample_mask(width=8, height=6) -> np.ndarray:
    mask = np.zeros((height, width), dtype=np.uint8)
    mask[1:4, 2:6] = 255
    return mask


# --- serialization ---------------------------------------------------------------


def test_mask_png_round_trip_is_lossless_8_bit_grayscale():
    mask = sample_mask()
    data = encode_mask_png(mask)
    with Image.open(BytesIO(data)) as image:
        assert image.format == "PNG" and image.mode == "L"
        assert image.size == (8, 6)  # width x height, i.e. array shape (6, 8)
    assert np.array_equal(decode_mask_png(data), mask)
    assert count_selected(mask) == 12


def test_encode_rejects_wrong_shape_or_dtype():
    with pytest.raises(ValueError):
        encode_mask_png(np.zeros((2, 2, 3), dtype=np.uint8))
    with pytest.raises(ValueError):
        encode_mask_png(np.zeros((2, 2), dtype=np.float32))


# --- polarity and validation of uploaded masks ----------------------------------


def test_polarity_255_is_selected_and_0_is_excluded():
    mask = decode_uploaded_binary_mask(png(Image.fromarray(sample_mask(), "L")), 8, 6)
    assert mask[2, 3] == 255 and mask[0, 0] == 0
    assert count_selected(mask) == 12


def test_browser_style_opaque_gray_rgba_png_is_accepted():
    rgba = np.zeros((6, 8, 4), dtype=np.uint8)
    rgba[..., 3] = 255
    rgba[1:4, 2:6, :3] = 255
    mask = decode_uploaded_binary_mask(png(Image.fromarray(rgba, "RGBA")), 8, 6)
    assert np.array_equal(mask, sample_mask())


@pytest.mark.parametrize(
    ("make", "code"),
    [
        (lambda: b"not a png", "mask_invalid"),
        (lambda: png(Image.new("L", (9, 6))), "mask_wrong_size"),
        (lambda: png(Image.fromarray(np.full((6, 8), 128, np.uint8), "L")), "mask_not_binary"),
        (lambda: png(Image.new("RGB", (8, 6), (255, 0, 0))), "mask_not_gray"),
        (lambda: png(Image.new("RGBA", (8, 6), (255, 255, 255, 100))), "mask_has_transparency"),
    ],
)
def test_invalid_uploaded_masks_are_rejected(make, code):
    with pytest.raises(MaskRejectedError) as error:
        decode_uploaded_binary_mask(make(), 8, 6)
    assert error.value.code == code


def test_non_png_formats_are_rejected():
    buffer = BytesIO()
    Image.new("L", (8, 6)).save(buffer, format="JPEG")
    with pytest.raises(MaskRejectedError) as error:
        decode_uploaded_binary_mask(buffer.getvalue(), 8, 6)
    assert error.value.code == "mask_not_png"


# --- provider output -------------------------------------------------------------


def test_provider_masks_must_be_binary_uint8_of_the_image_size():
    assert as_binary_mask(sample_mask(), 8, 6).shape == (6, 8)
    for bad in (
        np.zeros((6, 8), dtype=np.float32),
        np.zeros((8, 6), dtype=np.uint8),  # transposed: dimensions are checked
        np.full((6, 8), 7, dtype=np.uint8),
        np.zeros((6, 8, 1), dtype=np.uint8),
        [[0]],
        None,
    ):
        with pytest.raises(ProviderOutputError):
            as_binary_mask(bad, 8, 6)


# --- alpha composition -----------------------------------------------------------


def test_mask_becomes_alpha_and_rgb_is_preserved_everywhere():
    rng = np.random.default_rng(0)
    rgb = rng.integers(0, 256, (6, 8, 3), dtype=np.uint8)
    mask = sample_mask()
    result = apply_mask_as_alpha(Image.fromarray(rgb, "RGB"), mask)
    out = np.array(result)
    assert result.mode == "RGBA" and result.size == (8, 6)
    assert np.array_equal(out[..., :3], rgb)  # also where alpha is 0
    assert np.array_equal(out[..., 3], mask)  # 255 opaque, 0 transparent


def test_existing_transparency_is_kept_and_soft_values_scale_alpha():
    rgba = np.zeros((2, 2, 4), dtype=np.uint8)
    rgba[..., 3] = [[255, 0], [128, 255]]
    soft = np.array([[255, 255], [255, 100]], dtype=np.uint8)
    out = np.array(apply_mask_as_alpha(Image.fromarray(rgba, "RGBA"), soft))[..., 3]
    assert out.tolist() == [[255, 0], [128, 100]]


def test_composition_requires_matching_sizes():
    with pytest.raises(ValueError):
        apply_mask_as_alpha(Image.new("RGB", (4, 4)), np.zeros((3, 4), dtype=np.uint8))


# --- prompts and capabilities ----------------------------------------------------


def test_valid_prompts_in_original_pixels():
    prompts = validate_prompts(
        [{"x": 10, "y": 20, "foreground": True}, {"x": 0, "y": 100, "foreground": False}],
        {"x": 5, "y": 5, "width": 50, "height": 40},
        200,
        100,
        CAPS,
    )
    assert [(p.x, p.y, p.foreground) for p in prompts.points] == [(10, 20, True), (0, 100, False)]
    assert (prompts.box.x, prompts.box.width) == (5, 50)


@pytest.mark.parametrize(
    ("points", "box", "code"),
    [
        ([], None, "prompt_required"),
        ([{"x": 201, "y": 5, "foreground": True}], None, "prompt_out_of_bounds"),
        ([{"x": -1, "y": 5, "foreground": True}], None, "prompt_out_of_bounds"),
        ([{"x": float("nan"), "y": 5, "foreground": True}], None, "invalid_prompt"),
        ([], {"x": 0, "y": 0, "width": 0, "height": 10}, "invalid_prompt"),
        ([], {"x": 150, "y": 0, "width": 60, "height": 10}, "prompt_out_of_bounds"),
        ([{"x": 1, "y": 1, "foreground": True}] * 4, None, "too_many_points"),
    ],
)
def test_invalid_prompts_are_rejected(points, box, code):
    with pytest.raises(PromptError) as error:
        validate_prompts(points, box, 200, 100, CAPS)
    assert error.value.code == code


def test_unsupported_prompt_types_are_rejected_not_emulated():
    box_only = ProviderCapabilities(False, True, False, True, 0)
    points_only = ProviderCapabilities(True, False, False, True, 5)
    point = [{"x": 1, "y": 1, "foreground": True}]
    with pytest.raises(PromptError) as error:
        validate_prompts(point, None, 10, 10, box_only)
    assert error.value.code == "prompt_unsupported"
    with pytest.raises(PromptError) as error:
        validate_prompts([], {"x": 0, "y": 0, "width": 5, "height": 5}, 10, 10, points_only)
    assert error.value.code == "prompt_unsupported"


def test_empty_prompts_are_allowed_when_the_provider_does_not_need_them():
    automatic = ProviderCapabilities(False, False, False, False, 0)
    assert validate_prompts([], None, 10, 10, automatic).is_empty
