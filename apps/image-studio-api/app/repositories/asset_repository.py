import sqlite3

from app.domain.models import Asset, AssetKind

_COLUMNS = (
    "id, project_id, kind, original_filename, storage_path, mime_type, image_format,"
    " width, height, file_size, sha256, created_at, parent_asset_id"
)


def _to_asset(row: sqlite3.Row) -> Asset:
    return Asset(
        id=row["id"],
        project_id=row["project_id"],
        kind=AssetKind(row["kind"]),
        original_filename=row["original_filename"],
        storage_path=row["storage_path"],
        mime_type=row["mime_type"],
        image_format=row["image_format"],
        width=row["width"],
        height=row["height"],
        file_size=row["file_size"],
        sha256=row["sha256"],
        created_at=row["created_at"],
        parent_asset_id=row["parent_asset_id"],
    )


class AssetRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def insert(self, asset: Asset) -> None:
        self._connection.execute(
            f"INSERT INTO assets ({_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                asset.id,
                asset.project_id,
                asset.kind.value,
                asset.original_filename,
                asset.storage_path,
                asset.mime_type,
                asset.image_format,
                asset.width,
                asset.height,
                asset.file_size,
                asset.sha256,
                asset.created_at,
                asset.parent_asset_id,
            ),
        )

    def get(self, project_id: str, asset_id: str) -> Asset | None:
        row = self._connection.execute(
            f"SELECT {_COLUMNS} FROM assets WHERE id = ? AND project_id = ?",
            (asset_id, project_id),
        ).fetchone()
        return _to_asset(row) if row else None

    def list_for_project(self, project_id: str) -> list[Asset]:
        rows = self._connection.execute(
            f"SELECT {_COLUMNS} FROM assets WHERE project_id = ? ORDER BY created_at, id",
            (project_id,),
        ).fetchall()
        return [_to_asset(row) for row in rows]

    def has_children(self, asset_id: str) -> bool:
        row = self._connection.execute(
            "SELECT 1 FROM assets WHERE parent_asset_id = ? LIMIT 1", (asset_id,)
        ).fetchone()
        return row is not None

    def delete(self, asset_id: str) -> None:
        self._connection.execute("DELETE FROM assets WHERE id = ?", (asset_id,))
