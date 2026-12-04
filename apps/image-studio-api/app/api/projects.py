from fastapi import APIRouter, Response, status

from app.api.deps import ProjectServiceDep
from app.schemas.project import ProjectCreate, ProjectResponse, ProjectUpdate

router = APIRouter(prefix="/projects", tags=["projects"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, service: ProjectServiceDep) -> ProjectResponse:
    return ProjectResponse.from_domain(service.create(payload.name, payload.description))


@router.get("")
def list_projects(service: ProjectServiceDep) -> list[ProjectResponse]:
    return [ProjectResponse.from_domain(project) for project in service.list()]


@router.get("/{project_id}")
def get_project(project_id: str, service: ProjectServiceDep) -> ProjectResponse:
    return ProjectResponse.from_domain(service.get(project_id))


@router.patch("/{project_id}")
def update_project(
    project_id: str, payload: ProjectUpdate, service: ProjectServiceDep
) -> ProjectResponse:
    changes = payload.model_dump(exclude_unset=True)
    return ProjectResponse.from_domain(service.update(project_id, changes))


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: str, service: ProjectServiceDep) -> Response:
    service.delete(project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
