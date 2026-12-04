"""Domain records. Independent of FastAPI, SQLite and Pillow."""

from dataclasses import dataclass
from enum import StrEnum

PROJECT_SCHEMA_VERSION = 1


class AssetKind(StrEnum):
    ORIGINAL = "original"
    INTERMEDIATE = "intermediate"
    MASK = "mask"
    RECONSTRUCTION = "reconstruction"
    PREVIEW = "preview"
    EXPORT = "export"


# Directory of each asset kind inside a project directory.
ASSET_KIND_DIRECTORIES: dict[AssetKind, str] = {
    AssetKind.ORIGINAL: "originals",
    AssetKind.INTERMEDIATE: "intermediates",
    AssetKind.MASK: "masks",
    AssetKind.RECONSTRUCTION: "reconstructions",
    AssetKind.PREVIEW: "previews",
    AssetKind.EXPORT: "exports",
}


@dataclass(frozen=True)
class Project:
    id: str
    name: str
    description: str | None
    schema_version: int
    created_at: str
    updated_at: str


@dataclass(frozen=True)
class Asset:
    """An image file belonging to a project.

    Dimensions are in original-image pixels. ``storage_path`` is relative to the
    storage root and never exposed through the API.
    """

    id: str
    project_id: str
    kind: AssetKind
    original_filename: str
    storage_path: str
    mime_type: str
    image_format: str
    width: int
    height: int
    file_size: int
    sha256: str
    created_at: str
    parent_asset_id: str | None
