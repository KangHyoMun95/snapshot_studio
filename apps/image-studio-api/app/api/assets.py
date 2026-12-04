from fastapi import APIRouter, Response, UploadFile, status
from fastapi.responses import FileResponse

from app.api.deps import AssetServiceDep, SettingsDep
from app.schemas.asset import AssetResponse

router = APIRouter(prefix="/projects/{project_id}/assets", tags=["assets"])


@router.post("", status_code=status.HTTP_201_CREATED)
def upload_image(
    project_id: str, file: UploadFile, service: AssetServiceDep, settings: SettingsDep
) -> AssetResponse:
    # Read one byte past the limit so an oversized upload is detected without
    # loading an unbounded file into memory.
    data = file.file.read(settings.max_upload_bytes + 1)
    asset = service.upload_original(project_id, file.filename, data)
    return AssetResponse.from_domain(asset)


@router.get("")
def list_assets(project_id: str, service: AssetServiceDep) -> list[AssetResponse]:
    return [AssetResponse.from_domain(asset) for asset in service.list(project_id)]


@router.get("/{asset_id}")
def get_asset(project_id: str, asset_id: str, service: AssetServiceDep) -> AssetResponse:
    return AssetResponse.from_domain(service.get(project_id, asset_id))


@router.get("/{asset_id}/content")
def get_asset_content(
    project_id: str, asset_id: str, service: AssetServiceDep
) -> FileResponse:
    path, asset = service.content(project_id, asset_id)
    return FileResponse(
        path,
        media_type=asset.mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=31536000, immutable",
        },
    )


@router.delete("/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_asset(project_id: str, asset_id: str, service: AssetServiceDep) -> Response:
    service.delete(project_id, asset_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
