from fastapi import APIRouter, UploadFile, status

from app.api.deps import SettingsDep, TextMaskServiceDep
from app.schemas.text_mask import (
    SoftMaskCreate,
    TextMaskCombine,
    TextMaskCreate,
    TextMaskRefine,
    TextMaskResponse,
)

router = APIRouter(tags=["text-masks"])
projects = "/projects/{project_id}"


@router.post(
    projects + "/assets/{asset_id}/text-masks", status_code=status.HTTP_201_CREATED
)
def generate_text_mask(
    project_id: str, asset_id: str, payload: TextMaskCreate, service: TextMaskServiceDep
) -> TextMaskResponse:
    """Extract the text pixels of one region (an OCR region id or a custom region) into a
    new binary mask of the image's size. Synchronous."""
    custom = payload.custom_region.model_dump(exclude_none=True) if payload.custom_region else None
    created = service.generate(
        project_id,
        asset_id,
        text_region_id=payload.text_region_id,
        custom_region=custom,
        params=payload.params.to_domain(),
    )
    return TextMaskResponse.from_text_mask(created)


@router.get(projects + "/assets/{asset_id}/text-masks")
def list_text_masks(
    project_id: str, asset_id: str, service: TextMaskServiceDep
) -> list[TextMaskResponse]:
    """Every text mask of the image, all revisions, oldest first."""
    return [
        TextMaskResponse.from_text_mask(item) for item in service.list_for_asset(project_id, asset_id)
    ]


@router.post(
    projects + "/assets/{asset_id}/text-masks/combine", status_code=status.HTTP_201_CREATED
)
def combine_text_masks(
    project_id: str, asset_id: str, payload: TextMaskCombine, service: TextMaskServiceDep
) -> TextMaskResponse:
    """Union (or intersection) of the explicitly listed binary text masks; starts a new
    lineage and leaves the inputs untouched."""
    return TextMaskResponse.from_text_mask(
        service.combine(project_id, asset_id, payload.mask_ids, payload.operation)
    )


@router.get(projects + "/text-masks/{mask_id}")
def get_text_mask(project_id: str, mask_id: str, service: TextMaskServiceDep) -> TextMaskResponse:
    return TextMaskResponse.from_text_mask(service.get(project_id, mask_id))


@router.get(projects + "/text-masks/{mask_id}/revisions")
def list_text_mask_revisions(
    project_id: str, mask_id: str, service: TextMaskServiceDep
) -> list[TextMaskResponse]:
    """The whole lineage of a mask (generated mask first), whichever revision is asked for."""
    return [
        TextMaskResponse.from_text_mask(item)
        for item in service.list_revisions(project_id, mask_id)
    ]


@router.post(
    projects + "/text-masks/{mask_id}/revisions", status_code=status.HTTP_201_CREATED
)
def save_text_mask_revision(
    project_id: str,
    mask_id: str,
    file: UploadFile,
    service: TextMaskServiceDep,
    settings: SettingsDep,
) -> TextMaskResponse:
    """Save hand-edited pixels (PNG, image size, values 0/255) as a new revision."""
    data = file.file.read(settings.max_upload_bytes + 1)
    return TextMaskResponse.from_text_mask(service.save_edit(project_id, mask_id, data))


@router.post(projects + "/text-masks/{mask_id}/refine", status_code=status.HTTP_201_CREATED)
def refine_text_mask(
    project_id: str, mask_id: str, payload: TextMaskRefine, service: TextMaskServiceDep
) -> TextMaskResponse:
    """Apply morphology (open, close, erode, dilate, component filter, hole filling, edge
    expansion) to a mask; the result is a new revision."""
    return TextMaskResponse.from_text_mask(
        service.refine(project_id, mask_id, payload.refine.to_domain())
    )


@router.post(projects + "/text-masks/{mask_id}/soft-mask", status_code=status.HTTP_201_CREATED)
def create_soft_mask(
    project_id: str, mask_id: str, payload: SoftMaskCreate, service: TextMaskServiceDep
) -> TextMaskResponse:
    """Soft blending mask (Gaussian feather) made from a binary mask. Separate artefact."""
    return TextMaskResponse.from_text_mask(
        service.make_soft_mask(project_id, mask_id, payload.feather_px)
    )
