import json
import sqlite3

from app.domain.text_mask import TextMask, TextMaskInfo, TextMaskOperation
from app.repositories.segmentation_repository import mask_from_row

_SELECT = """
    SELECT m.*, t.root_mask_id, t.text_region_id, t.operation, t.method, t.parameters_json,
           t.region_polygon_json, t.provider_metadata_json AS text_provider_metadata_json,
           t.source_mask_ids_json
    FROM text_masks t JOIN masks m ON m.asset_id = t.asset_id
"""


def _to_text_mask(row: sqlite3.Row) -> TextMask:
    polygon = row["region_polygon_json"]
    info = TextMaskInfo(
        asset_id=row["asset_id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        root_mask_id=row["root_mask_id"],
        text_region_id=row["text_region_id"],
        operation=TextMaskOperation(row["operation"]),
        method=row["method"],
        parameters=json.loads(row["parameters_json"]),
        region_polygon=[tuple(p) for p in json.loads(polygon)] if polygon else None,
        provider_metadata=json.loads(row["text_provider_metadata_json"]),
        source_mask_ids=json.loads(row["source_mask_ids_json"]),
    )
    return TextMask(mask=mask_from_row(row), info=info)


class TextMaskRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def insert(self, info: TextMaskInfo) -> None:
        self._connection.execute(
            "INSERT INTO text_masks (asset_id, project_id, source_asset_id, root_mask_id,"
            " text_region_id, operation, method, parameters_json, region_polygon_json,"
            " provider_metadata_json, source_mask_ids_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                info.asset_id,
                info.project_id,
                info.source_asset_id,
                info.root_mask_id,
                info.text_region_id,
                info.operation.value,
                info.method,
                json.dumps(info.parameters),
                json.dumps(info.region_polygon) if info.region_polygon else None,
                json.dumps(info.provider_metadata),
                json.dumps(info.source_mask_ids),
            ),
        )

    def get(self, project_id: str, mask_id: str) -> TextMask | None:
        row = self._connection.execute(
            f"{_SELECT} WHERE t.asset_id = ? AND t.project_id = ?", (mask_id, project_id)
        ).fetchone()
        return _to_text_mask(row) if row else None

    def list_for_asset(self, project_id: str, asset_id: str) -> list[TextMask]:
        rows = self._connection.execute(
            f"{_SELECT} WHERE t.project_id = ? AND t.source_asset_id = ?"
            " ORDER BY m.created_at, m.revision, m.asset_id",
            (project_id, asset_id),
        ).fetchall()
        return [_to_text_mask(row) for row in rows]

    def list_lineage(self, project_id: str, root_mask_id: str) -> list[TextMask]:
        """Every revision that descends from ``root_mask_id`` (the root included)."""
        rows = self._connection.execute(
            f"{_SELECT} WHERE t.project_id = ? AND t.root_mask_id = ?"
            " ORDER BY m.revision, m.created_at, m.asset_id",
            (project_id, root_mask_id),
        ).fetchall()
        return [_to_text_mask(row) for row in rows]

    def next_revision(self, root_mask_id: str) -> int:
        row = self._connection.execute(
            "SELECT COALESCE(MAX(m.revision), -1) FROM text_masks t"
            " JOIN masks m ON m.asset_id = t.asset_id WHERE t.root_mask_id = ?",
            (root_mask_id,),
        ).fetchone()
        return int(row[0]) + 1
