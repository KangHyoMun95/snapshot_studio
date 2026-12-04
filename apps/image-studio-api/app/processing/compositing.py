"""Apply a mask to an image as its alpha channel."""

import numpy as np
from PIL import Image


def apply_mask_as_alpha(image: Image.Image, mask: np.ndarray) -> Image.Image:
    """Return an RGBA copy of ``image`` whose alpha is ``mask``.

    The RGB values are copied unchanged, also where the mask is 0, so nothing of the
    source content is lost. If the source already has transparency the result's alpha is
    the product of both, so existing transparent areas stay transparent. ``image`` and
    ``mask`` must have the same pixel size.
    """
    width, height = image.size
    if mask.shape != (height, width):
        raise ValueError("The mask and the image must have the same size")
    rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
    source_alpha = rgba[..., 3].astype(np.uint16)
    rgba[..., 3] = ((source_alpha * mask.astype(np.uint16) + 127) // 255).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")
