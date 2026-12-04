"""SQLite connection, versioned schema and transactions.

The schema version is stored in ``PRAGMA user_version``. Each entry of
``MIGRATIONS`` upgrades the database by exactly one version and runs in a single
transaction together with the version bump. Migrations are append-only: never edit
a migration that has shipped, add a new one.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

_MIGRATION_1 = (
    """
    CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        schema_version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN
            ('original', 'intermediate', 'mask', 'reconstruction', 'preview', 'export')),
        original_filename TEXT NOT NULL,
        storage_path TEXT NOT NULL UNIQUE,
        mime_type TEXT NOT NULL,
        image_format TEXT NOT NULL,
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        file_size INTEGER NOT NULL CHECK (file_size > 0),
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        parent_asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE
    )
    """,
    "CREATE INDEX idx_assets_project ON assets(project_id, created_at)",
    "CREATE INDEX idx_assets_parent ON assets(parent_asset_id)",
)

_MIGRATION_2 = (
    """
    CREATE TABLE ocr_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        model_id TEXT,
        config_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        image_width INTEGER,
        image_height INTEGER,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        duration_ms INTEGER,
        error_code TEXT,
        error_message TEXT,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        provider_metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX idx_ocr_runs_asset ON ocr_runs(source_asset_id, created_at)",
    """
    CREATE TABLE text_regions (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES ocr_runs(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        reading_order INTEGER NOT NULL,
        text TEXT NOT NULL,
        polygon_json TEXT NOT NULL,
        bbox_x INTEGER NOT NULL,
        bbox_y INTEGER NOT NULL,
        bbox_width INTEGER NOT NULL,
        bbox_height INTEGER NOT NULL,
        detection_confidence REAL,
        recognition_confidence REAL,
        rotation_degrees REAL,
        language TEXT,
        provider_metadata_json TEXT NOT NULL DEFAULT '{}',
        corrected_text TEXT,
        corrected_polygon_json TEXT,
        corrected_bbox_x INTEGER,
        corrected_bbox_y INTEGER,
        corrected_bbox_width INTEGER,
        corrected_bbox_height INTEGER,
        corrected_at TEXT
    )
    """,
    "CREATE INDEX idx_text_regions_run ON text_regions(run_id, reading_order)",
)

MIGRATIONS: tuple[tuple[str, ...], ...] = (_MIGRATION_1, _MIGRATION_2)
SCHEMA_VERSION = len(MIGRATIONS)


def connect(path: Path) -> sqlite3.Connection:
    """Open a connection with foreign keys enforced and manual transactions."""
    connection = sqlite3.connect(
        path, isolation_level=None, check_same_thread=False, timeout=10
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def migrate(connection: sqlite3.Connection) -> None:
    current: int = connection.execute("PRAGMA user_version").fetchone()[0]
    if current > SCHEMA_VERSION:
        raise RuntimeError(
            f"Database schema version {current} is newer than supported {SCHEMA_VERSION}"
        )
    for version in range(current + 1, SCHEMA_VERSION + 1):
        with transaction(connection):
            for statement in MIGRATIONS[version - 1]:
                connection.execute(statement)
            connection.execute(f"PRAGMA user_version = {version}")


def initialize_database(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = connect(path)
    try:
        connection.execute("PRAGMA journal_mode = WAL")
        migrate(connection)
    finally:
        connection.close()


@contextmanager
def transaction(connection: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    connection.execute("BEGIN IMMEDIATE")
    try:
        yield connection
    except BaseException:
        connection.execute("ROLLBACK")
        raise
    connection.execute("COMMIT")
