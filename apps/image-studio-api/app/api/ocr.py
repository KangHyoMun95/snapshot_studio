from fastapi import APIRouter, BackgroundTasks, Response, status

from app.api.deps import OcrHolderDep, OcrServiceDep, SettingsDep
from app.providers.ocr.base import OcrConfig
from app.schemas.ocr import OcrRunCreate, OcrRunResponse, TextRegionResponse, TextRegionUpdate
from app.services.ocr_service import execute_ocr_run

router = APIRouter(prefix="/projects/{project_id}", tags=["ocr"])


@router.post(
    "/assets/{asset_id}/ocr-runs", status_code=status.HTTP_202_ACCEPTED
)
def start_ocr_run(
    project_id: str,
    asset_id: str,
    payload: OcrRunCreate,
    background_tasks: BackgroundTasks,
    service: OcrServiceDep,
    settings: SettingsDep,
    holder: OcrHolderDep,
) -> OcrRunResponse:
    """Queue an OCR run. Poll ``GET /ocr-runs/{run_id}`` for its status."""
    run = service.start_run(
        project_id,
        asset_id,
        OcrConfig(language=payload.language, max_inference_side=payload.max_inference_side),
    )
    background_tasks.add_task(execute_ocr_run, settings, holder, run.id)
    return OcrRunResponse.from_domain(run)


@router.get("/assets/{asset_id}/ocr-runs")
def list_ocr_runs(
    project_id: str, asset_id: str, service: OcrServiceDep
) -> list[OcrRunResponse]:
    return [OcrRunResponse.from_domain(run) for run in service.list_runs(project_id, asset_id)]


@router.get("/ocr-runs/{run_id}")
def get_ocr_run(project_id: str, run_id: str, service: OcrServiceDep) -> OcrRunResponse:
    return OcrRunResponse.from_domain(service.get_run(project_id, run_id))


@router.get("/ocr-runs/{run_id}/regions")
def list_text_regions(
    project_id: str, run_id: str, service: OcrServiceDep
) -> list[TextRegionResponse]:
    return [
        TextRegionResponse.from_domain(region)
        for region in service.list_regions(project_id, run_id)
    ]


@router.get("/ocr-runs/{run_id}/regions/{region_id}")
def get_text_region(
    project_id: str, run_id: str, region_id: str, service: OcrServiceDep
) -> TextRegionResponse:
    return TextRegionResponse.from_domain(service.get_region(project_id, run_id, region_id))


@router.patch("/ocr-runs/{run_id}/regions/{region_id}")
def correct_text_region(
    project_id: str,
    run_id: str,
    region_id: str,
    payload: TextRegionUpdate,
    service: OcrServiceDep,
) -> TextRegionResponse:
    changes = payload.model_dump(exclude_unset=True)
    return TextRegionResponse.from_domain(
        service.correct_region(project_id, run_id, region_id, changes)
    )
