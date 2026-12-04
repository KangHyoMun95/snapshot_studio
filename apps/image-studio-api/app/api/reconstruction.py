from fastapi import APIRouter, BackgroundTasks, status

from app.api.deps import ReconRegistryDep, ReconServiceDep, SettingsDep
from app.schemas.reconstruction import (
    ReconstructionCompare,
    ReconstructionProviderResponse,
    ReconstructionRunCreate,
    ReconstructionRunResponse,
)
from app.services.reconstruction_service import execute_reconstruction_run

router = APIRouter(tags=["reconstruction"])
projects = "/projects/{project_id}"


@router.get("/reconstruction/providers")
def list_providers(registry: ReconRegistryDep) -> list[ReconstructionProviderResponse]:
    """Providers, their methods, and whether each is installed and has its model files."""
    return [ReconstructionProviderResponse.from_holder(h) for h in registry.all()]


@router.post(
    projects + "/assets/{asset_id}/reconstruction-runs", status_code=status.HTTP_202_ACCEPTED
)
def start_reconstruction(
    project_id: str,
    asset_id: str,
    payload: ReconstructionRunCreate,
    background_tasks: BackgroundTasks,
    service: ReconServiceDep,
    settings: SettingsDep,
    registry: ReconRegistryDep,
) -> ReconstructionRunResponse:
    """Queue the removal of the text under the listed masks (their union). The source image
    is not modified; the result becomes a new `reconstruction` asset."""
    (run,) = service.start_runs(
        project_id, asset_id, payload.mask_ids, [payload.config.to_domain()]
    )
    background_tasks.add_task(execute_reconstruction_run, settings, registry, run.id)
    return ReconstructionRunResponse.from_domain(run)


@router.post(
    projects + "/assets/{asset_id}/reconstruction-runs/compare",
    status_code=status.HTTP_202_ACCEPTED,
)
def compare_reconstructions(
    project_id: str,
    asset_id: str,
    payload: ReconstructionCompare,
    background_tasks: BackgroundTasks,
    service: ReconServiceDep,
    settings: SettingsDep,
    registry: ReconRegistryDep,
) -> list[ReconstructionRunResponse]:
    """Queue one run per configuration on the same masks; the runs share a `group_id`."""
    runs = service.start_runs(
        project_id, asset_id, payload.mask_ids, [c.to_domain() for c in payload.configs]
    )
    for run in runs:
        background_tasks.add_task(execute_reconstruction_run, settings, registry, run.id)
    return [ReconstructionRunResponse.from_domain(run) for run in runs]


@router.get(projects + "/assets/{asset_id}/reconstruction-runs")
def list_reconstruction_runs(
    project_id: str, asset_id: str, service: ReconServiceDep
) -> list[ReconstructionRunResponse]:
    """Every run for the image, newest first."""
    return [
        ReconstructionRunResponse.from_domain(run) for run in service.list_runs(project_id, asset_id)
    ]


@router.get(projects + "/reconstruction-runs/{run_id}")
def get_reconstruction_run(
    project_id: str, run_id: str, service: ReconServiceDep
) -> ReconstructionRunResponse:
    return ReconstructionRunResponse.from_domain(service.get_run(project_id, run_id))
