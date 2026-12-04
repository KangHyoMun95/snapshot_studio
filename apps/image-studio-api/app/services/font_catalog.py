import hashlib
import os
import tempfile
import threading
from pathlib import Path

from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError, PayloadTooLargeError
from app.processing.fonts import (
    FONT_SUFFIXES,
    MAX_FONT_BYTES,
    SYSTEM_FONT_DIRS,
    FontFormatError,
    FontRecord,
    discover_fonts,
    read_font_faces,
)
from app.processing.text_rendering import RenderError, load_font
from app.services.clock import utc_now
from app.storage import database


class FontCatalog:
    """The fonts available to analysis and rendering, discovered lazily and cached.

    Sources: system directories, configured directories, fonts uploaded by the user. A scan
    reads font headers only; nothing is installed or downloaded.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.Lock()
        self._fonts: dict[str, FontRecord] | None = None

    def _directories(self) -> list[tuple[Path, str]]:
        directories: list[tuple[Path, str]] = []
        if self._settings.include_system_fonts:
            directories += [(Path(d), "system") for d in SYSTEM_FONT_DIRS]
        directories += [(Path(d), "configured") for d in self._settings.font_dirs]
        directories.append((self._settings.user_fonts_dir, "user"))
        return directories

    def _scan(self) -> dict[str, FontRecord]:
        return {f.id: f for f in discover_fonts(self._directories())}

    def all(self) -> list[FontRecord]:
        with self._lock:
            if self._fonts is None:
                self._fonts = self._scan()
            return list(self._fonts.values())

    def get(self, font_id: str) -> FontRecord | None:
        return next((font for font in self.all() if font.id == font_id), None)

    def rescan(self) -> list[FontRecord]:
        with self._lock:
            self._fonts = self._scan()
            return list(self._fonts.values())

    def add_user_font(self, filename: str, data: bytes, license_note: str | None) -> list[FontRecord]:
        """Store an uploaded font file. The file must parse as a font and load in FreeType;
        the user is responsible for having the right to use it (``license_note``)."""
        if not data:
            raise InvalidInputError("The uploaded file is empty", "empty_file")
        if len(data) > MAX_FONT_BYTES:
            raise PayloadTooLargeError("The font file is too large", "file_too_large")
        suffix = Path(filename).suffix.lower()
        if suffix not in FONT_SUFFIXES:
            raise InvalidInputError("Only .ttf, .otf and .ttc fonts are accepted", "unsupported_font")
        digest = hashlib.sha256(data).hexdigest()
        directory = self._settings.user_fonts_dir
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / f"{digest[:16]}{suffix}"
        with self._lock:
            connection = database.connect(self._settings.database_path)
            try:
                if connection.execute("SELECT 1 FROM user_fonts WHERE sha256 = ?", (digest,)).fetchone():
                    raise ConflictError("This font file was already uploaded", "font_exists")
                descriptor, temporary_name = tempfile.mkstemp(dir=directory, suffix=".part")
                temporary = Path(temporary_name)
                try:
                    with os.fdopen(descriptor, "wb") as handle:
                        handle.write(data)
                    faces = read_font_faces(temporary, "user")
                    load_font(temporary, 0, 24.0)  # FreeType must accept it too
                    temporary.replace(target)
                except (FontFormatError, RenderError) as error:
                    raise InvalidInputError(str(error), "unsupported_font") from error
                finally:
                    temporary.unlink(missing_ok=True)
                faces = read_font_faces(target, "user")
                with database.transaction(connection):
                    for face in faces:
                        connection.execute(
                            "INSERT OR REPLACE INTO user_fonts (font_id, sha256, original_filename,"
                            " license_note, created_at) VALUES (?, ?, ?, ?, ?)",
                            (face.id, digest if face.face_index == 0 else f"{digest}#{face.face_index}",
                             Path(filename).name[:200], license_note, utc_now()),
                        )
            except BaseException:
                target.unlink(missing_ok=True) if not self._known(connection, digest) else None
                raise
            finally:
                connection.close()
            self._fonts = None
        return faces

    @staticmethod
    def _known(connection, digest: str) -> bool:
        return connection.execute("SELECT 1 FROM user_fonts WHERE sha256 = ?", (digest,)).fetchone() is not None

    def delete_user_font(self, font_id: str) -> None:
        font = self.get(font_id)
        if font is None:
            raise NotFoundError("Font not found", "font_not_found")
        if font.source != "user":
            raise ConflictError("Only uploaded fonts can be removed", "font_not_removable")
        connection = database.connect(self._settings.database_path)
        try:
            with database.transaction(connection):
                connection.execute(
                    "DELETE FROM user_fonts WHERE font_id = ? OR sha256 LIKE ?",
                    (font_id, f"{font.path.stem}%"),
                )
        finally:
            connection.close()
        font.path.unlink(missing_ok=True)
        with self._lock:
            self._fonts = None

    def license_note(self, font_id: str) -> str | None:
        connection = database.connect(self._settings.database_path)
        try:
            row = connection.execute(
                "SELECT license_note FROM user_fonts WHERE font_id = ?", (font_id,)
            ).fetchone()
        finally:
            connection.close()
        return row[0] if row else None
