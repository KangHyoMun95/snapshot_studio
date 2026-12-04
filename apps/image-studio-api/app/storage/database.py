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

_MIGRATION_3 = (
    """
    CREATE TABLE segmentation_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        model_id TEXT,
        prompts_json TEXT NOT NULL,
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
        provider_metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX idx_segmentation_runs_asset ON segmentation_runs(source_asset_id, created_at)",
    """
    CREATE TABLE masks (
        asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES segmentation_runs(id) ON DELETE CASCADE,
        parent_mask_id TEXT REFERENCES masks(asset_id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('binary', 'soft')),
        origin TEXT NOT NULL CHECK (origin IN ('provider', 'user_edit')),
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        selected_pixels INTEGER NOT NULL CHECK (selected_pixels >= 0),
        score REAL,
        revision INTEGER NOT NULL CHECK (revision >= 0),
        created_at TEXT NOT NULL,
        provenance_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX idx_masks_source ON masks(source_asset_id, created_at)",
    "CREATE INDEX idx_masks_run ON masks(run_id, revision)",
    """
    CREATE TABLE derivations (
        asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
        operation TEXT NOT NULL,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        mask_asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX idx_derivations_mask ON derivations(mask_asset_id)",
)

_MIGRATION_4 = (
    """
    CREATE TABLE text_masks (
        asset_id TEXT PRIMARY KEY REFERENCES masks(asset_id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        root_mask_id TEXT NOT NULL REFERENCES masks(asset_id) ON DELETE CASCADE,
        text_region_id TEXT REFERENCES text_regions(id) ON DELETE SET NULL,
        operation TEXT NOT NULL
            CHECK (operation IN ('generate', 'refine', 'edit', 'combine', 'soften')),
        method TEXT,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        region_polygon_json TEXT,
        provider_metadata_json TEXT NOT NULL DEFAULT '{}',
        source_mask_ids_json TEXT NOT NULL DEFAULT '[]'
    )
    """,
    "CREATE INDEX idx_text_masks_source ON text_masks(source_asset_id)",
    "CREATE INDEX idx_text_masks_root ON text_masks(root_mask_id)",
    "CREATE INDEX idx_text_masks_region ON text_masks(text_region_id)",
)

_MIGRATION_5 = (
    """
    CREATE TABLE reconstruction_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        mask_asset_ids_json TEXT NOT NULL,
        group_id TEXT,
        provider TEXT NOT NULL,
        method TEXT NOT NULL,
        model_id TEXT,
        config_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        image_width INTEGER,
        image_height INTEGER,
        region_x INTEGER,
        region_y INTEGER,
        region_width INTEGER,
        region_height INTEGER,
        masked_pixels INTEGER,
        output_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        duration_ms INTEGER,
        error_code TEXT,
        error_message TEXT,
        provider_metadata_json TEXT NOT NULL DEFAULT '{}',
        diagnostics_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX idx_reconstruction_runs_asset ON reconstruction_runs(source_asset_id, created_at)",
    "CREATE INDEX idx_reconstruction_runs_group ON reconstruction_runs(group_id)",
)

_MIGRATION_6 = (
    """
    CREATE TABLE typography_analyses (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        text_region_id TEXT REFERENCES text_regions(id) ON DELETE SET NULL,
        mask_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        text TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        analysis_version INTEGER NOT NULL,
        config_json TEXT NOT NULL,
        properties_json TEXT NOT NULL DEFAULT '{}',
        candidates_json TEXT NOT NULL DEFAULT '[]',
        observations_json TEXT NOT NULL DEFAULT '{}',
        provider_metadata_json TEXT NOT NULL DEFAULT '{}',
        overrides_json TEXT NOT NULL DEFAULT '{}',
        confirmed_at TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        duration_ms INTEGER,
        error_code TEXT,
        error_message TEXT
    )
    """,
    "CREATE INDEX idx_typography_asset ON typography_analyses(source_asset_id, created_at)",
    "CREATE INDEX idx_typography_region ON typography_analyses(text_region_id)",
    """
    CREATE TABLE user_fonts (
        font_id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL UNIQUE,
        original_filename TEXT NOT NULL,
        license_note TEXT,
        created_at TEXT NOT NULL
    )
    """,
)

MIGRATIONS: tuple[tuple[str, ...], ...] = (
    _MIGRATION_1,
    _MIGRATION_2,
    _MIGRATION_3,
    _MIGRATION_4,
    _MIGRATION_5,
    _MIGRATION_6,
)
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
