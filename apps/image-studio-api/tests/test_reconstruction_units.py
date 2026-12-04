import numpy as np
import pytest

from app.processing.geometry import BoundingBox
from app.processing.reconstruction import (
    composite,
    crop,
    expand_mask,
    processing_region,
    union_masks,
)
from app.providers.reconstruction import lama, opencv_inpaint
from app.providers.reconstruction.base import (
    ProviderOutputError,
    ReconstructionConfig,
    as_rgb_crop,
)


def blank(h=40, w=60):
    return np.zeros((h, w), dtype=np.uint8)


def test_mask_expansion_grows_by_the_radius_and_keeps_the_input():
    mask = blank()
    mask[20, 30] = 255
    grown = expand_mask(mask, 2)
    assert grown[20, 32] == 255 and grown[18, 30] == 255 and grown[20, 33] == 0
    assert (mask > 0).sum() == 1 and set(np.unique(grown)) <= {0, 255}
    assert np.array_equal(expand_mask(mask, 0), mask)
    with pytest.raises(ValueError):
        expand_mask(mask, 999)
    soft = mask.copy()
    soft[0, 0] = 90
    with pytest.raises(ValueError):
        expand_mask(soft, 1)


def test_processing_region_is_the_padded_bounding_box_clipped_to_the_image():
    mask = blank()
    mask[10:15, 20:30] = 255
    assert processing_region(mask, 0) == BoundingBox(20, 10, 10, 5)
    assert processing_region(mask, 4) == BoundingBox(16, 6, 18, 13)
    assert processing_region(mask, 500) == BoundingBox(0, 0, 60, 40)  # clipped, not negative
    assert processing_region(blank(), 8) is None  # nothing selected


def test_composite_with_a_hard_edge_leaves_everything_outside_the_mask_identical():
    rng = np.random.default_rng(3)
    source = rng.integers(0, 255, (40, 60, 3), dtype=np.uint8)
    mask = blank()
    mask[15:25, 20:40] = 255
    region = processing_region(mask, 6)
    assert region is not None
    filled = np.full((region.height, region.width, 3), 7, dtype=np.uint8)
    result = composite(source, filled, mask, region)
    assert np.array_equal(result[mask == 0], source[mask == 0])
    assert (result[mask > 0] == 7).all()
    assert source is not result and not np.array_equal(source, result)


def test_feathering_blends_a_band_outside_the_mask_and_is_bounded():
    source = np.full((40, 60, 3), 200, dtype=np.uint8)
    mask = blank()
    mask[15:25, 20:40] = 255
    region = processing_region(mask, 12)
    assert region is not None
    filled = np.zeros((region.height, region.width, 3), dtype=np.uint8)
    result = composite(source, filled, mask, region, feather_px=2.0)
    assert (result[mask > 0] == 0).all()
    assert 0 < result[14, 30, 0] < 200  # the pixel next to the mask is blended
    assert result[0, 0, 0] == 200 and result[39, 59, 0] == 200  # far away: untouched
    with pytest.raises(ValueError):
        composite(source, filled, mask, region, feather_px=-1)


def test_composite_rejects_mismatched_shapes():
    source = np.zeros((40, 60, 3), dtype=np.uint8)
    mask = blank()
    mask[5:10, 5:10] = 255
    region = BoundingBox(0, 0, 20, 20)
    with pytest.raises(ValueError):
        composite(source, np.zeros((10, 10, 3), dtype=np.uint8), mask, region)
    with pytest.raises(ValueError):
        composite(source, np.zeros((20, 20, 3), dtype=np.uint8), blank(10, 10), region)


def test_union_of_masks():
    first, second = blank(), blank()
    first[0:5, 0:5] = 255
    second[3:8, 3:8] = 255
    merged = union_masks([first, second])
    assert (merged > 0).sum() == 25 + 25 - 4
    with pytest.raises(ValueError):
        union_masks([first, blank(10, 10)])
    with pytest.raises(ValueError):
        union_masks([])


def test_crop_returns_an_independent_contiguous_copy():
    image = np.arange(40 * 60 * 3, dtype=np.uint8).reshape(40, 60, 3)
    piece = crop(image, BoundingBox(10, 5, 8, 6))
    assert piece.shape == (6, 8, 3) and piece.flags["C_CONTIGUOUS"]
    piece[:] = 0
    assert image[5, 10].any()


def test_provider_result_validation():
    good = np.zeros((4, 5, 3), dtype=np.uint8)
    assert as_rgb_crop(good, 4, 5) is good
    for bad in (good.astype(np.float32), good[..., 0], good[:3], "not an array", None):
        with pytest.raises(ProviderOutputError):
            as_rgb_crop(bad, 4, 5)


@pytest.mark.parametrize("method", opencv_inpaint.METHODS)
def test_opencv_methods_fill_a_flat_background_and_keep_the_context(method):
    background = np.full((60, 120, 3), (210, 190, 160), dtype=np.uint8)
    image = background.copy()
    image[25:35, 40:80] = (20, 20, 20)  # "text"
    mask = blank(60, 120)
    mask[24:36, 39:81] = 255
    provider = opencv_inpaint.create_provider()
    output = provider.reconstruct(image, mask, BoundingBox(0, 0, 120, 60), ReconstructionConfig(method=method))
    assert output.image.shape == image.shape and output.image.dtype == np.uint8
    error = np.abs(output.image[mask > 0].astype(int) - background[mask > 0].astype(int)).mean()
    assert error < 8
    assert output.diagnostics["masked_pixels"] == int((mask > 0).sum())
    assert output.metadata["method"] == method


def test_unknown_opencv_method_is_rejected():
    mask = blank(20, 20)
    mask[5:8, 5:8] = 255
    with pytest.raises(ValueError):
        opencv_inpaint.create_provider().reconstruct(
            np.zeros((20, 20, 3), dtype=np.uint8), mask, BoundingBox(0, 0, 20, 20),
            ReconstructionConfig(method="magic"),
        )


def test_lama_fits_small_crops_unscaled_and_large_crops_scaled_down():
    small_image = np.full((100, 200, 3), 90, dtype=np.uint8)
    small_mask = blank(100, 200)
    small_mask[40:50, 60:90] = 255
    image, mask, scale, content = lama.fit_to_network(small_image, small_mask)
    assert image.shape == (512, 512, 3) and mask.shape == (512, 512)
    assert scale == 1.0 and content == (100, 200)
    assert mask[:100, :200].sum() == small_mask.sum() and mask[100:].sum() == 0

    large_image = np.full((1024, 2048, 3), 90, dtype=np.uint8)
    large_mask = np.zeros((1024, 2048), dtype=np.uint8)
    large_mask[500:510, 1000:1002] = 255  # thinner than one scaled pixel
    image, mask, scale, content = lama.fit_to_network(large_image, large_mask)
    assert scale == 0.25 and content == (256, 512)
    assert mask.any()  # a sliver is not lost by downscaling
