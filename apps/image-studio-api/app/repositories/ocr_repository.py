import json
import sqlite3
from typing import Any

from app.domain.ocr import OcrRun, OcrRunStatus, RegionCorrection, TextRegion
from app.processing.geometry import BoundingBox

_RUN_SELECT = """
    SELECT r.*, (SELECT COUNT(*) FROM text_regions t WHERE t.run_id = r.id) AS region_count
    FROM ocr_runs r
"""


def _to_run(row: sqlite3.Row) -> OcrRun:
    return OcrRun(
        id=row["id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        provider=row["provider"],
        model_id=row["model_id"],
        config=json.loads(row["config_json"]),
        status=OcrRunStatus(row["status"]),
        created_at=row["created_at"],
        image_width=row["image_width"],
        image_height=row["image_height"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        duration_ms=row["duration_ms"],
        error_code=row["error_code"],
        error_message=row["error_message"],
        warnings=json.loads(row["warnings_json"]),
        provider_metadata=json.loads(row["provider_metadata_json"]),
        region_count=row["region_count"],
    )


def _to_region(row: sqlite3.Row) -> TextRegion:
    correction = None
    if row["corrected_at"] is not None:
        polygon_json = row["corrected_polygon_json"]
        correction = RegionCorrection(
            text=row["corrected_text"],
            polygon=[tuple(p) for p in json.loads(polygon_json)] if polygon_json else None,
            bounding_box=(
                BoundingBox(
                    row["corrected_bbox_x"],
                    row["corrected_bbox_y"],
                    row["corrected_bbox_width"],
                    row["corrected_bbox_height"],
                )
                if row["corrected_bbox_x"] is not None
                else None
            ),
            updated_at=row["corrected_at"],
        )
    return TextRegion(
        id=row["id"],
        run_id=row["run_id"],
        source_asset_id=row["source_asset_id"],
        reading_order=row["reading_order"],
        text=row["text"],
        polygon=[tuple(p) for p in json.loads(row["polygon_json"])],
        bounding_box=BoundingBox(
            row["bbox_x"], row["bbox_y"], row["bbox_width"], row["bbox_height"]
        ),
        detection_confidence=row["detection_confidence"],
        recognition_confidence=row["recognition_confidence"],
        rotation_degrees=row["rotation_degrees"],
        language=row["language"],
        provider_metadata=json.loads(row["provider_metadata_json"]),
        correction=correction,
    )


class OcrRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    # --- runs -------------------------------------------------------------------

    def insert_run(self, run: OcrRun) -> None:
        self._connection.execute(
            "INSERT INTO ocr_runs (id, project_id, source_asset_id, provider, model_id,"
            " config_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                run.id,
                run.project_id,
                run.source_asset_id,
                run.provider,
                run.model_id,
                json.dumps(run.config),
                run.status.value,
                run.created_at,
            ),
        )

    def get_run(self, project_id: str, run_id: str) -> OcrRun | None:
        row = self._connection.execute(
            f"{_RUN_SELECT} WHERE r.id = ? AND r.project_id = ?", (run_id, project_id)
        ).fetchone()
        return _to_run(row) if row else None

    def get_run_by_id(self, run_id: str) -> OcrRun | None:
        row = self._connection.execute(f"{_RUN_SELECT} WHERE r.id = ?", (run_id,)).fetchone()
        return _to_run(row) if row else None

    def list_runs(self, project_id: str, asset_id: str) -> list[OcrRun]:
        rows = self._connection.execute(
            f"{_RUN_SELECT} WHERE r.project_id = ? AND r.source_asset_id = ?"
            " ORDER BY r.created_at DESC, r.id",
            (project_id, asset_id),
        ).fetchall()
        return [_to_run(row) for row in rows]

    def mark_running(self, run_id: str, started_at: str) -> None:
        self._connection.execute(
            "UPDATE ocr_runs SET status = 'running', started_at = ? WHERE id = ?",
            (started_at, run_id),
        )

    def mark_succeeded(
        self,
        run_id: str,
        *,
        model_id: str | None,
        image_width: int,
        image_height: int,
        finished_at: str,
        duration_ms: int,
        warnings: list[str],
        provider_metadata: dict[str, Any],
    ) -> None:
        self._connection.execute(
            "UPDATE ocr_runs SET status = 'succeeded', model_id = ?, image_width = ?,"
            " image_height = ?, finished_at = ?, duration_ms = ?, warnings_json = ?,"
            " provider_metadata_json = ? WHERE id = ?",
            (
                model_id,
                image_width,
                image_height,
                finished_at,
                duration_ms,
                json.dumps(warnings),
                json.dumps(provider_metadata),
                run_id,
            ),
        )

    def mark_failed(
        self,
        run_id: str,
        *,
        error_code: str,
        error_message: str,
        finished_at: str,
        duration_ms: int | None,
    ) -> None:
        self._connection.execute(
            "UPDATE ocr_runs SET status = 'failed', error_code = ?, error_message = ?,"
            " finished_at = ?, duration_ms = ? WHERE id = ?",
            (error_code, error_message, finished_at, duration_ms, run_id),
        )

    def fail_unfinished_runs(self, finished_at: str) -> int:
        cursor = self._connection.execute(
            "UPDATE ocr_runs SET status = 'failed', error_code = 'interrupted',"
            " error_message = 'The server stopped before this run finished',"
            " finished_at = ? WHERE status IN ('queued', 'running')",
            (finished_at,),
        )
        return cursor.rowcount

    # --- regions ----------------------------------------------------------------

    def insert_region(self, region: TextRegion) -> None:
        box = region.bounding_box
        self._connection.execute(
            "INSERT INTO text_regions (id, run_id, source_asset_id, reading_order, text,"
            " polygon_json, bbox_x, bbox_y, bbox_width, bbox_height, detection_confidence,"
            " recognition_confidence, rotation_degrees, language, provider_metadata_json)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                region.id,
                region.run_id,
                region.source_asset_id,
                region.reading_order,
                region.text,
                json.dumps(region.polygon),
                box.x,
                box.y,
                box.width,
                box.height,
                region.detection_confidence,
                region.recognition_confidence,
                region.rotation_degrees,
                region.language,
                json.dumps(region.provider_metadata),
            ),
        )

    def list_regions(self, run_id: str) -> list[TextRegion]:
        rows = self._connection.execute(
            "SELECT * FROM text_regions WHERE run_id = ? ORDER BY reading_order, id", (run_id,)
        ).fetchall()
        return [_to_region(row) for row in rows]

    def get_region(self, run_id: str, region_id: str) -> TextRegion | None:
        row = self._connection.execute(
            "SELECT * FROM text_regions WHERE id = ? AND run_id = ?", (region_id, run_id)
        ).fetchone()
        return _to_region(row) if row else None

    def get_region_by_id(self, region_id: str) -> TextRegion | None:
        row = self._connection.execute(
            "SELECT * FROM text_regions WHERE id = ?", (region_id,)
        ).fetchone()
        return _to_region(row) if row else None

    def save_correction(self, region_id: str, correction: RegionCorrection | None) -> None:
        """Replace the user correction. Only ``corrected_*`` columns are touched."""
        if correction is None:
            self._connection.execute(
                "UPDATE text_regions SET corrected_text = NULL, corrected_polygon_json = NULL,"
                " corrected_bbox_x = NULL, corrected_bbox_y = NULL, corrected_bbox_width = NULL,"
                " corrected_bbox_height = NULL, corrected_at = NULL WHERE id = ?",
                (region_id,),
            )
            return
        box = correction.bounding_box
        self._connection.execute(
            "UPDATE text_regions SET corrected_text = ?, corrected_polygon_json = ?,"
            " corrected_bbox_x = ?, corrected_bbox_y = ?, corrected_bbox_width = ?,"
            " corrected_bbox_height = ?, corrected_at = ? WHERE id = ?",
            (
                correction.text,
                json.dumps(correction.polygon) if correction.polygon is not None else None,
                box.x if box else None,
                box.y if box else None,
                box.width if box else None,
                box.height if box else None,
                correction.updated_at,
                region_id,
            ),
        )
