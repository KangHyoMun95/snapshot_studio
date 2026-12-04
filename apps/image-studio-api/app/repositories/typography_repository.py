import json
import sqlite3
from typing import Any

from app.domain.ocr import OcrRunStatus
from app.domain.typography import PropertyStatus, TypographyAnalysis, TypographyProperty


def property_to_dict(prop: TypographyProperty) -> dict[str, Any]:
    return {
        "value": prop.value,
        "status": prop.status.value,
        "confidence": prop.confidence,
        "evidence": prop.evidence,
    }


def property_from_dict(data: dict[str, Any]) -> TypographyProperty:
    return TypographyProperty(
        value=data["value"],
        status=PropertyStatus(data["status"]),
        confidence=data.get("confidence"),
        evidence=data.get("evidence", {}),
    )


def _to_analysis(row: sqlite3.Row) -> TypographyAnalysis:
    return TypographyAnalysis(
        id=row["id"],
        project_id=row["project_id"],
        source_asset_id=row["source_asset_id"],
        text_region_id=row["text_region_id"],
        mask_asset_id=row["mask_asset_id"],
        text=row["text"],
        status=OcrRunStatus(row["status"]),
        analysis_version=row["analysis_version"],
        config=json.loads(row["config_json"]),
        created_at=row["created_at"],
        properties={k: property_from_dict(v) for k, v in json.loads(row["properties_json"]).items()},
        candidates=json.loads(row["candidates_json"]),
        observations=json.loads(row["observations_json"]),
        provider_metadata=json.loads(row["provider_metadata_json"]),
        overrides=json.loads(row["overrides_json"]),
        confirmed_at=row["confirmed_at"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        duration_ms=row["duration_ms"],
        error_code=row["error_code"],
        error_message=row["error_message"],
    )


class TypographyRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def insert(self, analysis: TypographyAnalysis) -> None:
        self._connection.execute(
            "INSERT INTO typography_analyses (id, project_id, source_asset_id, text_region_id,"
            " mask_asset_id, text, status, analysis_version, config_json, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                analysis.id,
                analysis.project_id,
                analysis.source_asset_id,
                analysis.text_region_id,
                analysis.mask_asset_id,
                analysis.text,
                analysis.status.value,
                analysis.analysis_version,
                json.dumps(analysis.config),
                analysis.created_at,
            ),
        )

    def get(self, project_id: str, analysis_id: str) -> TypographyAnalysis | None:
        row = self._connection.execute(
            "SELECT * FROM typography_analyses WHERE id = ? AND project_id = ?",
            (analysis_id, project_id),
        ).fetchone()
        return _to_analysis(row) if row else None

    def get_by_id(self, analysis_id: str) -> TypographyAnalysis | None:
        row = self._connection.execute(
            "SELECT * FROM typography_analyses WHERE id = ?", (analysis_id,)
        ).fetchone()
        return _to_analysis(row) if row else None

    def list_for_asset(self, project_id: str, asset_id: str) -> list[TypographyAnalysis]:
        rows = self._connection.execute(
            "SELECT * FROM typography_analyses WHERE project_id = ? AND source_asset_id = ?"
            " ORDER BY created_at DESC, id",
            (project_id, asset_id),
        ).fetchall()
        return [_to_analysis(row) for row in rows]

    def mark_running(self, analysis_id: str, started_at: str) -> None:
        self._connection.execute(
            "UPDATE typography_analyses SET status = 'running', started_at = ? WHERE id = ?",
            (started_at, analysis_id),
        )

    def mark_succeeded(
        self,
        analysis_id: str,
        *,
        properties: dict[str, TypographyProperty],
        candidates: list[dict[str, Any]],
        observations: dict[str, Any],
        provider_metadata: dict[str, Any],
        finished_at: str,
        duration_ms: int,
    ) -> None:
        self._connection.execute(
            "UPDATE typography_analyses SET status = 'succeeded', properties_json = ?,"
            " candidates_json = ?, observations_json = ?, provider_metadata_json = ?,"
            " finished_at = ?, duration_ms = ? WHERE id = ?",
            (
                json.dumps({k: property_to_dict(v) for k, v in properties.items()}),
                json.dumps(candidates),
                json.dumps(observations),
                json.dumps(provider_metadata),
                finished_at,
                duration_ms,
                analysis_id,
            ),
        )

    def mark_failed(
        self,
        analysis_id: str,
        *,
        error_code: str,
        error_message: str,
        finished_at: str,
        duration_ms: int | None,
    ) -> None:
        self._connection.execute(
            "UPDATE typography_analyses SET status = 'failed', error_code = ?, error_message = ?,"
            " finished_at = ?, duration_ms = ? WHERE id = ?",
            (error_code, error_message, finished_at, duration_ms, analysis_id),
        )

    def save_overrides(self, analysis_id: str, overrides: dict[str, Any], confirmed_at: str | None) -> None:
        self._connection.execute(
            "UPDATE typography_analyses SET overrides_json = ?, confirmed_at = ? WHERE id = ?",
            (json.dumps(overrides), confirmed_at, analysis_id),
        )

    def fail_unfinished(self, finished_at: str) -> int:
        cursor = self._connection.execute(
            "UPDATE typography_analyses SET status = 'failed', error_code = 'interrupted',"
            " error_message = 'The server stopped before this analysis finished', finished_at = ?"
            " WHERE status IN ('queued', 'running')",
            (finished_at,),
        )
        return cursor.rowcount
