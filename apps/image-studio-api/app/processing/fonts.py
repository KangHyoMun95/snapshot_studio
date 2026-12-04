"""Local font discovery and metadata. No dependency beyond the standard library and Pillow.

Fonts are never downloaded. They come from the system font directories, directories the
user configured explicitly (``IMAGE_STUDIO_FONT_DIRS``) and fonts the user uploaded into
the data directory. A small reader of the sfnt container (TrueType / OpenType / TTC)
provides what Pillow does not expose: the character coverage (``cmap``), the weight class
(``OS/2``) and the name table with the font's own license text. Fonts are identified by a
hash of their path and face index; the path itself never leaves the server.
"""

import hashlib
import logging
import os
import struct
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

logger = logging.getLogger(__name__)

FONT_SUFFIXES = {".ttf", ".otf", ".ttc"}
MAX_FONT_BYTES = 40 * 1024 * 1024
MAX_FACES = 16
SYSTEM_FONT_DIRS = (
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    "~/.fonts",
    "~/.local/share/fonts",
    "/Library/Fonts",
    "/System/Library/Fonts",
    "~/Library/Fonts",
    "C:/Windows/Fonts",
)


class FontFormatError(ValueError):
    """The file is not a font this reader understands."""


@dataclass(frozen=True)
class FontRecord:
    id: str
    path: Path
    face_index: int
    family: str
    style: str
    full_name: str
    weight: int  # CSS-like 100..900 (OS/2 usWeightClass)
    italic: bool
    source: str  # "system" | "configured" | "user"
    size_bytes: int
    license: str | None  # the font's own license text (name ID 13), when it carries one
    license_url: str | None
    coverage: tuple[tuple[int, int], ...] = field(repr=False, default=())  # inclusive ranges

    def supports(self, text: str) -> bool:
        """Whether the font maps every non-whitespace character of ``text``."""
        return all(self.has_codepoint(ord(c)) for c in set(text) if not c.isspace())

    def has_codepoint(self, codepoint: int) -> bool:
        low, high = 0, len(self.coverage) - 1
        while low <= high:
            middle = (low + high) // 2
            start, end = self.coverage[middle]
            if codepoint < start:
                high = middle - 1
            elif codepoint > end:
                low = middle + 1
            else:
                return True
        return False


def font_id(path: Path, face_index: int) -> str:
    return hashlib.sha1(f"{path.resolve()}#{face_index}".encode()).hexdigest()[:16]


# --- sfnt reading ---------------------------------------------------------------------


def _u16(data: bytes, offset: int) -> int:
    return struct.unpack_from(">H", data, offset)[0]


def _u32(data: bytes, offset: int) -> int:
    return struct.unpack_from(">I", data, offset)[0]


def _face_offsets(data: bytes) -> list[int]:
    if data[:4] == b"ttcf":
        count = min(_u32(data, 8), MAX_FACES)
        return [_u32(data, 12 + 4 * i) for i in range(count)]
    if data[:4] in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
        return [0]
    raise FontFormatError("Not a TrueType/OpenType font")


def _tables(data: bytes, face_offset: int) -> dict[str, tuple[int, int]]:
    count = _u16(data, face_offset + 4)
    tables: dict[str, tuple[int, int]] = {}
    for index in range(count):
        entry = face_offset + 12 + 16 * index
        tag = data[entry : entry + 4].decode("latin-1")
        offset, length = _u32(data, entry + 8), _u32(data, entry + 12)
        if offset + length <= len(data):
            tables[tag] = (offset, length)
    return tables


def _decode_name(platform: int, raw: bytes) -> str:
    if platform in (0, 3):
        return raw.decode("utf-16-be", errors="replace")
    return raw.decode("mac-roman", errors="replace")


def _names(data: bytes, table: tuple[int, int]) -> dict[int, str]:
    """Name records by name ID, preferring Windows English, then any Unicode, then Mac."""
    offset, length = table
    count, string_offset = _u16(data, offset + 2), _u16(data, offset + 4)
    best: dict[int, tuple[int, str]] = {}
    for index in range(count):
        record = offset + 6 + 12 * index
        if record + 12 > offset + length:
            break
        platform, _, language, name_id, size, start = struct.unpack_from(">HHHHHH", data, record)
        raw = data[offset + string_offset + start : offset + string_offset + start + size]
        rank = 0 if platform == 3 and language == 0x409 else 1 if platform in (0, 3) else 2
        text = _decode_name(platform, raw).strip("\x00 ")
        if text and (name_id not in best or rank < best[name_id][0]):
            best[name_id] = (rank, text)
    return {name_id: text for name_id, (_, text) in best.items()}


def _cmap_ranges(data: bytes, table: tuple[int, int]) -> tuple[tuple[int, int], ...]:
    """Unicode code point ranges of the best Unicode cmap subtable (formats 4 and 12)."""
    offset, length = table
    count = _u16(data, offset + 2)
    chosen: tuple[int, int] | None = None  # (priority, subtable offset)
    for index in range(count):
        platform, encoding, sub = struct.unpack_from(">HHI", data, offset + 4 + 8 * index)
        priority = {(3, 10): 0, (0, 4): 0, (0, 6): 0, (3, 1): 1, (0, 3): 1, (0, 2): 1}.get(
            (platform, encoding)
        )
        if priority is not None and (chosen is None or priority < chosen[0]):
            chosen = (priority, offset + sub)
    if chosen is None:
        return ()
    base = chosen[1]
    form = _u16(data, base)
    ranges: list[tuple[int, int]] = []
    if form == 12:
        groups = _u32(data, base + 12)
        for index in range(min(groups, 100_000)):
            start, end, _ = struct.unpack_from(">III", data, base + 16 + 12 * index)
            ranges.append((start, end))
    elif form == 4:
        segments = _u16(data, base + 6) // 2
        ends = base + 14
        starts = ends + 2 * segments + 2
        for index in range(segments):
            start, end = _u16(data, starts + 2 * index), _u16(data, ends + 2 * index)
            if start != 0xFFFF and start <= end:
                ranges.append((start, end))
    else:
        raise FontFormatError(f"Unsupported cmap format {form}")
    ranges.sort()
    merged: list[tuple[int, int]] = []
    for start, end in ranges:
        if merged and start <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return tuple(merged)


def read_font_faces(path: Path, source: str) -> list[FontRecord]:
    """Metadata of every face in ``path``. Raises ``FontFormatError`` for anything else."""
    size = path.stat().st_size
    if size > MAX_FONT_BYTES:
        raise FontFormatError("The font file is too large")
    data = path.read_bytes()
    faces: list[FontRecord] = []
    try:
        for face_index, face_offset in enumerate(_face_offsets(data)):
            tables = _tables(data, face_offset)
            if "name" not in tables or "cmap" not in tables:
                raise FontFormatError("The font has no name or cmap table")
            names = _names(data, tables["name"])
            family = names.get(16) or names.get(1)
            if not family:
                raise FontFormatError("The font has no family name")
            style = names.get(17) or names.get(2) or "Regular"
            weight, italic = 400, "italic" in style.lower() or "oblique" in style.lower()
            if "OS/2" in tables:
                os2, os2_length = tables["OS/2"]
                if os2_length >= 64:
                    weight = min(max(_u16(data, os2 + 4), 1), 1000)
                    italic = italic or bool(_u16(data, os2 + 62) & 1)
            faces.append(
                FontRecord(
                    id=font_id(path, face_index),
                    path=path,
                    face_index=face_index,
                    family=family,
                    style=style,
                    full_name=names.get(4) or f"{family} {style}",
                    weight=weight,
                    italic=italic,
                    source=source,
                    size_bytes=size,
                    license=names.get(13),
                    license_url=names.get(14),
                    coverage=_cmap_ranges(data, tables["cmap"]),
                )
            )
    except (struct.error, IndexError) as error:
        raise FontFormatError("The font file is damaged") from error
    return faces


def discover_fonts(
    directories: Iterable[tuple[Path, str]], limit: int = 5000
) -> list[FontRecord]:
    """Scan ``(directory, source)`` pairs. Unreadable or damaged files are skipped."""
    found: dict[str, FontRecord] = {}
    for directory, source in directories:
        directory = directory.expanduser()
        if not directory.is_dir():
            continue
        for root, _, files in os.walk(directory, followlinks=False):
            for name in sorted(files):
                path = Path(root) / name
                if path.suffix.lower() not in FONT_SUFFIXES or not path.is_file():
                    continue
                try:
                    for record in read_font_faces(path, source):
                        found.setdefault(record.id, record)
                except (FontFormatError, OSError) as error:
                    logger.debug("Skipping %s: %s", path, error)
                if len(found) >= limit:
                    return list(found.values())
    return sorted(found.values(), key=lambda f: (f.family.lower(), f.weight, f.italic, f.id))
