from pydantic import BaseModel

from app.domain.models import Asset, AssetKind


class AssetResponse(BaseModel):
    """Asset metadata. The storage path is deliberately not exposed."""

    id: str
    project_id: str
    kind: AssetKind
    original_filename: str
    mime_type: str
    image_format: str
    width: int
    height: int
    file_size: int
    sha256: str
    created_at: str
    parent_asset_id: str | None
    content_url: str

    @classmethod
    def from_domain(cls, asset: Asset) -> "AssetResponse":
        data = vars(asset).copy()
        del data["storage_path"]
        return cls(
            **data,
            content_url=f"/api/v1/projects/{asset.project_id}/assets/{asset.id}/content",
        )
