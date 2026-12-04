from fastapi import APIRouter, BackgroundTasks, Response, UploadFile, status

from app.api.deps import SegHolderDep, SegServiceDep, SettingsDep
from app.providers.segmentation.base import SegmentationConfig
from app.schemas.asset import AssetResponse
from app.schemas.segmentation import (
    MaskResponse,
    ProviderInfoResponse,
    SegmentationRunCreate,
    SegmentationRunResponse,
)
from app.services.segmentation_service import execute_segmentation_run

router = APIRouter(tags=["segmentation"])
projects = "/projects/{project_id}"


@router.get("/segmentation/provider")
def get_provider(holder: SegHolderDep) -> ProviderInfoResponse:
    """Provider name, capabilities and whether it is installed and its models present."""
    return ProviderInfoResponse.from_holder(holder)


@router.post(projects + "/assets/{asset_id}/segmentation-runs", status_code=status.HTTP_202_ACCEPTED)
def start_segmentation_run(
    project_id: str,
    asset_id: str,
    payload: SegmentationRunCreate,
    background_tasks: BackgroundTasks,
    service: SegServiceDep,
    settings: SettingsDep,
    holder: SegHolderDep,
) -> SegmentationRunResponse:
    """Queue a segmentation run with point/box prompts in original-image pixels."""
    run = service.start_run(
        project_id,
        asset_id,
        [point.model_dump() for point in payload.points],
        payload.box.model_dump() if payload.box else None,
        SegmentationConfig(),
    )
    background_tasks.add_task(execute_segmentation_run, settings, holder, run.id)
    return SegmentationRunResponse.from_domain(run)


@router.get(projects + "/assets/{asset_id}/segmentation-runs")
def list_segmentation_runs(
    project_id: str, asset_id: str, service: SegServiceDep
) -> list[SegmentationRunResponse]:
    return [
        SegmentationRunResponse.from_domain(run) for run in service.list_runs(project_id, asset_id)
    ]


@router.get(projects + "/segmentation-runs/{run_id}")
def get_segmentation_run(
    project_id: str, run_id: str, service: SegServiceDep
) -> SegmentationRunResponse:
    return SegmentationRunResponse.from_domain(service.get_run(project_id, run_id))


@router.get(projects + "/segmentation-runs/{run_id}/masks")
def list_run_masks(project_id: str, run_id: str, service: SegServiceDep) -> list[MaskResponse]:
    return [
        MaskResponse.from_domain(mask) for mask in service.list_masks_for_run(project_id, run_id)
    ]


@router.get(projects + "/assets/{asset_id}/masks")
def list_asset_masks(project_id: str, asset_id: str, service: SegServiceDep) -> list[MaskResponse]:
    return [
        MaskResponse.from_domain(mask)
        for mask in service.list_masks_for_asset(project_id, asset_id)
    ]


@router.get(projects + "/masks/{mask_id}")
def get_mask(project_id: str, mask_id: str, service: SegServiceDep) -> MaskResponse:
    return MaskResponse.from_domain(service.get_mask(project_id, mask_id))


@router.post(projects + "/masks/{mask_id}/revisions", status_code=status.HTTP_201_CREATED)
def save_mask_revision(
    project_id: str,
    mask_id: str,
    file: UploadFile,
    service: SegServiceDep,
    settings: SettingsDep,
) -> MaskResponse:
    """Save an edited binary mask (PNG, same size as the image, values 0/255) as a new
    revision. The previous mask is kept."""
    data = file.file.read(settings.max_upload_bytes + 1)
    return MaskResponse.from_domain(service.save_revision(project_id, mask_id, data))


@router.post(projects + "/masks/{mask_id}/foreground")
def generate_foreground(
    project_id: str, mask_id: str, response: Response, service: SegServiceDep
) -> AssetResponse:
    """Create the transparent foreground PNG for a mask (201), or return the one already
    made from the same mask (200)."""
    asset, created = service.generate_foreground(project_id, mask_id)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return AssetResponse.from_domain(asset)
