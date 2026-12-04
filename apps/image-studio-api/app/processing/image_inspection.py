"""Validate uploaded image bytes by decoding them. Never trusts names or MIME types."""

import warnings
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, UnidentifiedImageError


class ImageRejectedError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class ImageInfo:
    image_format: str
    mime_type: str
    extension: str
    width: int
    height: int


# EXIF orientations 5-8 rotate the picture by 90 degrees when displayed.
_EXIF_ORIENTATION = 0x0112
_TRANSPOSING_ORIENTATIONS = {5, 6, 7, 8}

_SUPPORTED = {
    "PNG": ("image/png", "png"),
    "JPEG": ("image/jpeg", "jpg"),
    "WEBP": ("image/webp", "webp"),
}


def inspect_image(data: bytes, max_pixels: int, max_side: int) -> ImageInfo:
    """Identify and fully decode ``data``; raise ``ImageRejectedError`` if unusable.

    ``width`` and ``height`` describe the EXIF-oriented image, as browsers display it and
    as all coordinates in Image Studio refer to it; the stored bytes are never changed.

    Dimensions are checked from the header before any pixel decoding so that a small
    file declaring a huge canvas cannot exhaust memory.
    """
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as image:
                image_format = image.format or ""
                width, height = image.size
                if image.getexif().get(_EXIF_ORIENTATION) in _TRANSPOSING_ORIENTATIONS:
                    width, height = height, width  # report the size a browser displays
                if image_format not in _SUPPORTED:
                    raise ImageRejectedError(
                        "unsupported_format", "Only PNG, JPEG and WebP images are supported"
                    )
                if width < 1 or height < 1:
                    raise ImageRejectedError("invalid_dimensions", "Image has no pixels")
                if max(width, height) > max_side or width * height > max_pixels:
                    raise ImageRejectedError(
                        "image_too_large",
                        f"Image dimensions {width}x{height} exceed the allowed maximum",
                    )
                image.load()  # full decode detects truncated or corrupted data
    except ImageRejectedError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
        # Pillow's own guard fires while opening, before our explicit dimension checks.
        raise ImageRejectedError(
            "image_too_large", "Image dimensions exceed the allowed maximum"
        ) from error
    except (
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
    ) as error:
        raise ImageRejectedError(
            "invalid_image", "The file is not a valid or complete image"
        ) from error

    mime_type, extension = _SUPPORTED[image_format]
    return ImageInfo(image_format, mime_type, extension, width, height)
