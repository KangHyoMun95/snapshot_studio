from pathlib import Path

from PIL import Image, ImageOps


def load_oriented(path: Path) -> Image.Image:
    """Load an image the way a browser displays it: EXIF orientation applied, nothing else
    changed. Coordinates everywhere in Image Studio refer to this orientation."""
    with Image.open(path) as image:
        oriented = ImageOps.exif_transpose(image)
        oriented.load()
        return oriented
