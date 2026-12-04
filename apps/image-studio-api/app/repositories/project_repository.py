import sqlite3

from app.domain.models import Project


def _to_project(row: sqlite3.Row) -> Project:
    return Project(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        schema_version=row["schema_version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


class ProjectRepository:
    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def insert(self, project: Project) -> None:
        self._connection.execute(
            "INSERT INTO projects (id, name, description, schema_version, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (
                project.id,
                project.name,
                project.description,
                project.schema_version,
                project.created_at,
                project.updated_at,
            ),
        )

    def get(self, project_id: str) -> Project | None:
        row = self._connection.execute(
            "SELECT * FROM projects WHERE id = ?", (project_id,)
        ).fetchone()
        return _to_project(row) if row else None

    def list(self) -> list[Project]:
        rows = self._connection.execute(
            "SELECT * FROM projects ORDER BY updated_at DESC, id"
        ).fetchall()
        return [_to_project(row) for row in rows]

    def update(
        self, project_id: str, name: str, description: str | None, updated_at: str
    ) -> None:
        self._connection.execute(
            "UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?",
            (name, description, updated_at, project_id),
        )

    def delete(self, project_id: str) -> None:
        self._connection.execute("DELETE FROM projects WHERE id = ?", (project_id,))
