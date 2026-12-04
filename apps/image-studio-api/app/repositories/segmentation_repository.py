import json
import sqlite3
from typing import Any

from app.domain.ocr import OcrRunStatus
from app.domain.segmentation import (
    BoxPrompt,
    Derivation,
    Mask,
    MaskKind,
    MaskOrigin,
    PointPrompt,
    Prompts,
    SegmentationRun,
)

_RUN_SELECT = """
    SELECT r.*, (SELECT COUNT(*) FROM masks m WHERE m.run_id = r.id) AS mask_count
    FROM segmentation_runs r
"""


def prompts_to_json(prompts: Prompts) -> str:
    return json.dumps(
        {
            "points": [{"x": p.x, "y": p.y, "foreground": p.foreground} for p in prompts.points],
            "box": (
                {
                    "x": prompts.box.x,
                    "y": prompts.box.y,
                    "width": prompts.box.width,
                    "height": prompts.box.height,
                }
                if prompts.box
                else None
            ),
        }
    )


def prompts_from_json(text: str) -> Prompts:
    data = json.loads(text)
    box = data["box"]
    return Prompts(
        points=tuple(PointPrompt(p["x"], p["y"], p["foreground"]) for p in data["points"]),
        box=BoxPrompt(box["x"], box["y"], box["width"], box["height"]) if box else None,
    )


def _to_run(row: sqlite3.Row) -> SegmentationRun:
    return SegmentationRun(
        id=row["id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        provider=row["provider"],
        model_id=row["model_id"],
        prompts=prompts_from_json(row["prompts_json"]),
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
        provider_metadata=json.loads(row["provider_metadata_json"]),
        mask_count=row["mask_count"],
    )


def mask_from_row(row: sqlite3.Row) -> Mask:
    return Mask(
        asset_id=row["asset_id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        run_id=row["run_id"],
        parent_mask_id=row["parent_mask_id"],
        kind=MaskKind(row["kind"]),
        origin=MaskOrigin(row["origin"]),
        width=row["width"],
        height=row["height"],
        selected_pixels=row["selected_pixels"],
        score=row["score"],
        created_at=row["created_at"],
        revision=row["revision"],
        provenance=json.loads(row["provenance_json"]),
    )


class SegmentationRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    # --- runs -------------------------------------------------------------------

    def insert_run(self, run: SegmentationRun) -> None:
        self._connection.execute(
            "INSERT INTO segmentation_runs (id, project_id, source_asset_id, provider, model_id,"
            " prompts_json, config_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                run.id,
                run.project_id,
                run.source_asset_id,
                run.provider,
                run.model_id,
                prompts_to_json(run.prompts),
                json.dumps(run.config),
                run.status.value,
                run.created_at,
            ),
        )

    def get_run(self, project_id: str, run_id: str) -> SegmentationRun | None:
        row = self._connection.execute(
            f"{_RUN_SELECT} WHERE r.id = ? AND r.project_id = ?", (run_id, project_id)
        ).fetchone()
        return _to_run(row) if row else None

    def get_run_by_id(self, run_id: str) -> SegmentationRun | None:
        row = self._connection.execute(f"{_RUN_SELECT} WHERE r.id = ?", (run_id,)).fetchone()
        return _to_run(row) if row else None

    def list_runs(self, project_id: str, asset_id: str) -> list[SegmentationRun]:
        rows = self._connection.execute(
            f"{_RUN_SELECT} WHERE r.project_id = ? AND r.source_asset_id = ?"
            " ORDER BY r.created_at DESC, r.id",
            (project_id, asset_id),
        ).fetchall()
        return [_to_run(row) for row in rows]

    def mark_running(self, run_id: str, started_at: str) -> None:
        self._connection.execute(
            "UPDATE segmentation_runs SET status = 'running', started_at = ? WHERE id = ?",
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
        provider_metadata: dict[str, Any],
    ) -> None:
        self._connection.execute(
            "UPDATE segmentation_runs SET status = 'succeeded', model_id = ?, image_width = ?,"
            " image_height = ?, finished_at = ?, duration_ms = ?, provider_metadata_json = ?"
            " WHERE id = ?",
            (
                model_id,
                image_width,
                image_height,
                finished_at,
                duration_ms,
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
            "UPDATE segmentation_runs SET status = 'failed', error_code = ?, error_message = ?,"
            " finished_at = ?, duration_ms = ? WHERE id = ?",
            (error_code, error_message, finished_at, duration_ms, run_id),
        )

    def fail_unfinished_runs(self, finished_at: str) -> int:
        cursor = self._connection.execute(
            "UPDATE segmentation_runs SET status = 'failed', error_code = 'interrupted',"
            " error_message = 'The server stopped before this run finished', finished_at = ?"
            " WHERE status IN ('queued', 'running')",
            (finished_at,),
        )
        return cursor.rowcount

    # --- masks ------------------------------------------------------------------

    def insert_mask(self, mask: Mask) -> None:
        self._connection.execute(
            "INSERT INTO masks (asset_id, project_id, source_asset_id, run_id, parent_mask_id,"
            " kind, origin, width, height, selected_pixels, score, revision, created_at,"
            " provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                mask.asset_id,
                mask.project_id,
                mask.source_asset_id,
                mask.run_id,
                mask.parent_mask_id,
                mask.kind.value,
                mask.origin.value,
                mask.width,
                mask.height,
                mask.selected_pixels,
                mask.score,
                mask.revision,
                mask.created_at,
                json.dumps(mask.provenance),
            ),
        )

    def get_mask(self, project_id: str, mask_id: str) -> Mask | None:
        row = self._connection.execute(
            "SELECT * FROM masks WHERE asset_id = ? AND project_id = ?", (mask_id, project_id)
        ).fetchone()
        return mask_from_row(row) if row else None

    def list_masks_for_run(self, run_id: str) -> list[Mask]:
        rows = self._connection.execute(
            "SELECT * FROM masks WHERE run_id = ? ORDER BY revision, created_at", (run_id,)
        ).fetchall()
        return [mask_from_row(row) for row in rows]

    def list_masks_for_asset(self, project_id: str, asset_id: str) -> list[Mask]:
        rows = self._connection.execute(
            "SELECT * FROM masks WHERE project_id = ? AND source_asset_id = ?"
            " AND asset_id NOT IN (SELECT asset_id FROM text_masks)"
            " ORDER BY created_at, revision",
            (project_id, asset_id),
        ).fetchall()
        return [mask_from_row(row) for row in rows]

    def is_text_mask(self, mask_id: str) -> bool:
        """Text masks have their own lineage and API (see TextMaskRepository)."""
        row = self._connection.execute(
            "SELECT 1 FROM text_masks WHERE asset_id = ?", (mask_id,)
        ).fetchone()
        return row is not None

    def latest_revision(self, run_id: str) -> int:
        row = self._connection.execute(
            "SELECT COALESCE(MAX(revision), -1) FROM masks WHERE run_id = ?", (run_id,)
        ).fetchone()
        return int(row[0])

    # --- derivations ------------------------------------------------------------

    def insert_derivation(self, derivation: Derivation) -> None:
        self._connection.execute(
            "INSERT INTO derivations (asset_id, operation, source_asset_id, mask_asset_id,"
            " parameters_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                derivation.asset_id,
                derivation.operation,
                derivation.source_asset_id,
                derivation.mask_asset_id,
                json.dumps(derivation.parameters),
                derivation.created_at,
            ),
        )

    def find_derivation(self, operation: str, mask_asset_id: str) -> Derivation | None:
        row = self._connection.execute(
            "SELECT * FROM derivations WHERE operation = ? AND mask_asset_id = ?"
            " ORDER BY created_at LIMIT 1",
            (operation, mask_asset_id),
        ).fetchone()
        return self._to_derivation(row) if row else None

    def get_derivation(self, asset_id: str) -> Derivation | None:
        row = self._connection.execute(
            "SELECT * FROM derivations WHERE asset_id = ?", (asset_id,)
        ).fetchone()
        return self._to_derivation(row) if row else None

    @staticmethod
    def _to_derivation(row: sqlite3.Row) -> Derivation:
        return Derivation(
            asset_id=row["asset_id"],
            operation=row["operation"],
            source_asset_id=row["source_asset_id"],
            mask_asset_id=row["mask_asset_id"],
            parameters=json.loads(row["parameters_json"]),
            created_at=row["created_at"],
        )
