import hashlib
import ntpath
import re
import sqlite3
from pathlib import Path

from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError, PayloadTooLargeError
from app.domain.models import Asset, AssetKind
from app.processing.image_inspection import ImageRejectedError, inspect_image
from app.repositories.asset_repository import AssetRepository
from app.repositories.project_repository import ProjectRepository
from app.services.clock import new_id, utc_now
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

_CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f]")
_MAX_FILENAME_LENGTH = 255


def sanitize_filename(filename: str | None, fallback: str) -> str:
    """Keep only a display name: no directories, control characters or excess length.

    The result is metadata only; it never takes part in storage paths.
    """
    name = ntpath.basename((filename or "").replace("/", "\\"))
    name = _CONTROL_CHARACTERS.sub("", name).strip().strip(".")
    return name[:_MAX_FILENAME_LENGTH] or fallback


class AssetService:
    def __init__(
        self, connection: sqlite3.Connection, storage: FileStorage, settings: Settings
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._settings = settings
        self._assets = AssetRepository(connection)
        self._projects = ProjectRepository(connection)

    def _require_project(self, project_id: str) -> None:
        if self._projects.get(project_id) is None:
            raise NotFoundError("Project not found", "project_not_found")

    def upload_original(self, project_id: str, filename: str | None, data: bytes) -> Asset:
        """Validate and store an uploaded image as an immutable original asset.

        The file is written first and the database row second; if the insert fails the
        file is removed again, so every committed row has its file.
        """
        self._require_project(project_id)
        if not data:
            raise InvalidInputError("The uploaded file is empty", "empty_file")
        if len(data) > self._settings.max_upload_bytes:
            raise PayloadTooLargeError(
                f"The file exceeds the {self._settings.max_upload_bytes} byte upload limit",
                "file_too_large",
            )
        try:
            info = inspect_image(
                data, self._settings.max_image_pixels, self._settings.max_image_side
            )
        except ImageRejectedError as error:
            raise InvalidInputError(error.message, error.code) from error

        asset_id = new_id()
        relative_path = self._storage.asset_path(
            project_id, AssetKind.ORIGINAL, asset_id, info.extension
        )
        asset = Asset(
            id=asset_id,
            project_id=project_id,
            kind=AssetKind.ORIGINAL,
            original_filename=sanitize_filename(filename, f"image.{info.extension}"),
            storage_path=relative_path,
            mime_type=info.mime_type,
            image_format=info.image_format,
            width=info.width,
            height=info.height,
            file_size=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            created_at=utc_now(),
            parent_asset_id=None,
        )
        self._storage.write_new(relative_path, data)
        try:
            with transaction(self._connection):
                self._require_project(project_id)
                self._assets.insert(asset)
        except BaseException:
            self._storage.delete_file(relative_path)
            raise
        return asset

    def list(self, project_id: str) -> list[Asset]:
        self._require_project(project_id)
        return self._assets.list_for_project(project_id)

    def get(self, project_id: str, asset_id: str) -> Asset:
        asset = self._assets.get(project_id, asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return asset

    def content(self, project_id: str, asset_id: str) -> tuple[Path, Asset]:
        asset = self.get(project_id, asset_id)
        path = self._storage.resolve(asset.storage_path)
        if not path.is_file():
            raise NotFoundError("Asset file is missing", "asset_file_missing")
        return path, asset

    def delete(self, project_id: str, asset_id: str) -> None:
        """Delete an asset that has no derived assets, then its file."""
        with transaction(self._connection):
            asset = self.get(project_id, asset_id)
            if self._assets.has_children(asset_id):
                raise ConflictError(
                    "Delete the assets derived from this asset first", "asset_has_derived_assets"
                )
            self._assets.delete(asset_id)
        self._storage.delete_file(asset.storage_path)
