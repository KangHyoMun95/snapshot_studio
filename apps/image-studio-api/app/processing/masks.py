"""Mask serialization and validation. See ``app.domain.segmentation`` for the format."""

from io import BytesIO

import numpy as np
from PIL import Image, UnidentifiedImageError

from app.domain.segmentation import EXCLUDED, SELECTED


class MaskRejectedError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def encode_mask_png(mask: np.ndarray) -> bytes:
    """Lossless 8-bit grayscale PNG of a 2-D uint8 mask."""
    if mask.ndim != 2 or mask.dtype != np.uint8:
        raise ValueError("A mask must be a 2-D uint8 array")
    buffer = BytesIO()
    Image.fromarray(mask, mode="L").save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def decode_mask_png(data: bytes) -> np.ndarray:
    """Decode a stored mask PNG to a 2-D uint8 array without changing values."""
    with Image.open(BytesIO(data)) as image:
        return np.array(image.convert("L"), dtype=np.uint8)


def decode_uploaded_binary_mask(data: bytes, width: int, height: int) -> np.ndarray:
    """Validate a client-supplied binary mask and return it as a 0/255 uint8 array.

    Accepts a PNG of exactly ``width x height``. Colour images are accepted only when
    they are visually gray (R = G = B) and fully opaque, which is what a browser canvas
    produces; every pixel must be exactly 0 or 255.
    """
    try:
        with Image.open(BytesIO(data)) as image:
            if image.format != "PNG":
                raise MaskRejectedError("mask_not_png", "The mask must be a PNG image")
            if image.size != (width, height):
                raise MaskRejectedError(
                    "mask_wrong_size",
                    f"The mask is {image.size[0]}x{image.size[1]} but the image is {width}x{height}",
                )
            image.load()
            if image.mode in ("LA", "RGBA", "PA") or "transparency" in image.info:
                rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
                if (rgba[..., 3] != 255).any():
                    raise MaskRejectedError(
                        "mask_has_transparency", "The mask must be fully opaque"
                    )
            rgb = np.array(image.convert("RGB"), dtype=np.uint8)
    except MaskRejectedError:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as error:
        raise MaskRejectedError("mask_invalid", "The file is not a valid mask image") from error

    if (rgb[..., 0] != rgb[..., 1]).any() or (rgb[..., 0] != rgb[..., 2]).any():
        raise MaskRejectedError("mask_not_gray", "The mask must be grayscale")
    mask = np.ascontiguousarray(rgb[..., 0])
    if not np.isin(mask, (EXCLUDED, SELECTED)).all():
        raise MaskRejectedError(
            "mask_not_binary", "A binary mask may only contain the values 0 and 255"
        )
    return mask


def count_selected(mask: np.ndarray) -> int:
    return int((mask == SELECTED).sum())
