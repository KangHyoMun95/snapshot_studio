import json
import sqlite3
from typing import Any

from app.domain.ocr import OcrRunStatus
from app.domain.reconstruction import ReconstructionRun
from app.processing.geometry import BoundingBox


def _to_run(row: sqlite3.Row) -> ReconstructionRun:
    region = (
        BoundingBox(row["region_x"], row["region_y"], row["region_width"], row["region_height"])
        if row["region_x"] is not None
        else None
    )
    return ReconstructionRun(
        id=row["id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        mask_asset_ids=json.loads(row["mask_asset_ids_json"]),
        group_id=row["group_id"],
        provider=row["provider"],
        method=row["method"],
        model_id=row["model_id"],
        config=json.loads(row["config_json"]),
        status=OcrRunStatus(row["status"]),
        created_at=row["created_at"],
        image_width=row["image_width"],
        image_height=row["image_height"],
        effective_region=region,
        masked_pixels=row["masked_pixels"],
        output_asset_id=row["output_asset_id"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        duration_ms=row["duration_ms"],
        error_code=row["error_code"],
        error_message=row["error_message"],
        provider_metadata=json.loads(row["provider_metadata_json"]),
        diagnostics=json.loads(row["diagnostics_json"]),
    )


class ReconstructionRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def insert_run(self, run: ReconstructionRun) -> None:
        self._connection.execute(
            "INSERT INTO reconstruction_runs (id, project_id, source_asset_id,"
            " mask_asset_ids_json, group_id, provider, method, model_id, config_json, status,"
            " created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                run.id,
                run.project_id,
                run.source_asset_id,
                json.dumps(run.mask_asset_ids),
                run.group_id,
                run.provider,
                run.method,
                run.model_id,
                json.dumps(run.config),
                run.status.value,
                run.created_at,
            ),
        )

    def get_run(self, project_id: str, run_id: str) -> ReconstructionRun | None:
        row = self._connection.execute(
            "SELECT * FROM reconstruction_runs WHERE id = ? AND project_id = ?",
            (run_id, project_id),
        ).fetchone()
        return _to_run(row) if row else None

    def get_run_by_id(self, run_id: str) -> ReconstructionRun | None:
        row = self._connection.execute(
            "SELECT * FROM reconstruction_runs WHERE id = ?", (run_id,)
        ).fetchone()
        return _to_run(row) if row else None

    def list_runs(self, project_id: str, asset_id: str) -> list[ReconstructionRun]:
        rows = self._connection.execute(
            "SELECT * FROM reconstruction_runs WHERE project_id = ? AND source_asset_id = ?"
            " ORDER BY created_at DESC, id",
            (project_id, asset_id),
        ).fetchall()
        return [_to_run(row) for row in rows]

    def mark_running(self, run_id: str, started_at: str) -> None:
        self._connection.execute(
            "UPDATE reconstruction_runs SET status = 'running', started_at = ? WHERE id = ?",
            (started_at, run_id),
        )

    def mark_succeeded(
        self,
        run_id: str,
        *,
        model_id: str | None,
        image_width: int,
        image_height: int,
        region: BoundingBox,
        masked_pixels: int,
        output_asset_id: str,
        finished_at: str,
        duration_ms: int,
        provider_metadata: dict[str, Any],
        diagnostics: dict[str, Any],
    ) -> None:
        self._connection.execute(
            "UPDATE reconstruction_runs SET status = 'succeeded', model_id = ?, image_width = ?,"
            " image_height = ?, region_x = ?, region_y = ?, region_width = ?, region_height = ?,"
            " masked_pixels = ?, output_asset_id = ?, finished_at = ?, duration_ms = ?,"
            " provider_metadata_json = ?, diagnostics_json = ? WHERE id = ?",
            (
                model_id,
                image_width,
                image_height,
                region.x,
                region.y,
                region.width,
                region.height,
                masked_pixels,
                output_asset_id,
                finished_at,
                duration_ms,
                json.dumps(provider_metadata),
                json.dumps(diagnostics),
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
            "UPDATE reconstruction_runs SET status = 'failed', error_code = ?, error_message = ?,"
            " finished_at = ?, duration_ms = ? WHERE id = ?",
            (error_code, error_message, finished_at, duration_ms, run_id),
        )

    def fail_unfinished_runs(self, finished_at: str) -> int:
        cursor = self._connection.execute(
            "UPDATE reconstruction_runs SET status = 'failed', error_code = 'interrupted',"
            " error_message = 'The server stopped before this run finished', finished_at = ?"
            " WHERE status IN ('queued', 'running')",
            (finished_at,),
        )
        return cursor.rowcount
