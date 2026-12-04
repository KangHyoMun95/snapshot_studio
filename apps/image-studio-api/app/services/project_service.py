import logging
import sqlite3

from app.core.errors import InvalidInputError, NotFoundError
from app.domain.models import PROJECT_SCHEMA_VERSION, Project
from app.repositories.project_repository import ProjectRepository
from app.services.clock import new_id, utc_now
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)


class ProjectService:
    def __init__(self, connection: sqlite3.Connection, storage: FileStorage) -> None:
        self._connection = connection
        self._projects = ProjectRepository(connection)
        self._storage = storage

    def create(self, name: str, description: str | None) -> Project:
        now = utc_now()
        project = Project(
            id=new_id(),
            name=name,
            description=description,
            schema_version=PROJECT_SCHEMA_VERSION,
            created_at=now,
            updated_at=now,
        )
        with transaction(self._connection):
            self._projects.insert(project)
        return project

    def list(self) -> list[Project]:
        return self._projects.list()

    def get(self, project_id: str) -> Project:
        project = self._projects.get(project_id)
        if project is None:
            raise NotFoundError("Project not found", "project_not_found")
        return project

    def update(self, project_id: str, changes: dict[str, str | None]) -> Project:
        """Apply the provided fields (``name`` and/or ``description``)."""
        if "name" in changes and changes["name"] is None:
            raise InvalidInputError("Project name cannot be empty")
        with transaction(self._connection):
            current = self.get(project_id)
            name = changes.get("name") or current.name
            description = changes["description"] if "description" in changes else current.description
            self._projects.update(project_id, name, description, utc_now())
        return self.get(project_id)

    def delete(self, project_id: str) -> None:
        """Delete the project rows (cascading to assets), then its files.

        The database commit comes first: a failure while removing files leaves only
        unreferenced files on disk, never database rows pointing at missing files.
        """
        with transaction(self._connection):
            self.get(project_id)
            self._projects.delete(project_id)
        self._storage.delete_project_directory(project_id)
