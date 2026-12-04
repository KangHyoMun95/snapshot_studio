"""Local filesystem storage with safe, server-generated relative paths."""

import logging
import os
import re
import shutil
import tempfile
from pathlib import Path

from app.domain.models import ASSET_KIND_DIRECTORIES, AssetKind

logger = logging.getLogger(__name__)

_ID_PATTERN = re.compile(r"[0-9a-f]{32}")
_EXTENSION_PATTERN = re.compile(r"[a-z0-9]{1,8}")


class UnsafePathError(ValueError):
    pass


class FileStorage:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    def asset_path(
        self, project_id: str, kind: AssetKind, asset_id: str, extension: str
    ) -> str:
        """Return the stable relative path ``projects/<project>/<kind dir>/<asset>.<ext>``."""
        if not _ID_PATTERN.fullmatch(project_id) or not _ID_PATTERN.fullmatch(asset_id):
            raise UnsafePathError("Invalid identifier")
        if not _EXTENSION_PATTERN.fullmatch(extension):
            raise UnsafePathError("Invalid extension")
        directory = ASSET_KIND_DIRECTORIES[kind]
        return f"projects/{project_id}/{directory}/{asset_id}.{extension}"

    def resolve(self, relative_path: str) -> Path:
        """Resolve a relative path, refusing anything that leaves the storage root."""
        candidate = Path(relative_path)
        if candidate.is_absolute() or ".." in candidate.parts:
            raise UnsafePathError("Path must be relative to the storage root")
        resolved = (self.root / candidate).resolve()
        if not resolved.is_relative_to(self.root) or resolved == self.root:
            raise UnsafePathError("Path escapes the storage root")
        return resolved

    def write_new(self, relative_path: str, data: bytes) -> None:
        """Atomically create a read-only file. Never replaces an existing file."""
        target = self.resolve(relative_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary_name = tempfile.mkstemp(dir=target.parent, suffix=".tmp")
        temporary = Path(temporary_name)
        try:
            with os.fdopen(descriptor, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            temporary.chmod(0o444)
            os.link(temporary, target)  # fails with FileExistsError instead of overwriting
        finally:
            temporary.unlink(missing_ok=True)

    def delete_file(self, relative_path: str) -> None:
        try:
            self.resolve(relative_path).unlink(missing_ok=True)
        except (OSError, UnsafePathError):
            logger.exception("Could not delete stored file %s", relative_path)

    def delete_project_directory(self, project_id: str) -> None:
        if not _ID_PATTERN.fullmatch(project_id):
            raise UnsafePathError("Invalid identifier")
        directory = self.root / "projects" / project_id  # validated id: no traversal
        try:
            if directory.is_symlink():
                directory.unlink()
            elif directory.exists():
                shutil.rmtree(directory)
        except OSError:
            logger.exception("Could not delete project directory %s", project_id)
