import logging
import sqlite3
from dataclasses import asdict
from typing import Any

import cv2
import numpy as np

from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError, PayloadTooLargeError
from app.domain.models import Asset, AssetKind
from app.domain.segmentation import MaskKind, MaskOrigin
from app.domain.text_mask import TextMask, TextMaskInfo, TextMaskOperation
from app.processing.geometry import GeometryError, Polygon, normalize_polygon
from app.processing.image_loading import load_oriented
from app.processing.masks import MaskRejectedError, decode_mask_png, decode_uploaded_binary_mask
from app.processing.text_mask import (
    ExtractionParams,
    RefineParams,
    TextMaskError,
    box_polygon,
    combine_masks,
    extract_text_mask,
    refine_mask,
    rotated_box_polygon,
    soften,
)
from app.repositories.asset_repository import AssetRepository
from app.repositories.ocr_repository import OcrRepository
from app.repositories.segmentation_repository import SegmentationRepository
from app.repositories.text_mask_repository import TextMaskRepository
from app.services.clock import new_id
from app.services.mask_store import DerivedAssetStore
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)

ENGINE = {"library": "opencv", "version": cv2.__version__}


class TextMaskService:
    """Text pixel masks for OCR regions: generation, refinement, revisions, combination.

    Generation is synchronous (milliseconds per region, no model), unlike OCR and
    segmentation runs.
    """

    def __init__(
        self,
        connection: sqlite3.Connection,
        storage: FileStorage,
        settings: Settings,
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._settings = settings
        self._assets = AssetRepository(connection)
        self._ocr = OcrRepository(connection)
        self._segmentation = SegmentationRepository(connection)
        self._repo = TextMaskRepository(connection)
        self._store = DerivedAssetStore(connection, storage)

    # --- reading ---------------------------------------------------------------------

    def get(self, project_id: str, mask_id: str) -> TextMask:
        found = self._repo.get(project_id, mask_id)
        if found is None:
            raise NotFoundError("Text mask not found", "text_mask_not_found")
        return found

    def list_for_asset(self, project_id: str, asset_id: str) -> list[TextMask]:
        self._require_asset(project_id, asset_id)
        return self._repo.list_for_asset(project_id, asset_id)

    def list_revisions(self, project_id: str, mask_id: str) -> list[TextMask]:
        mask = self.get(project_id, mask_id)
        return self._repo.list_lineage(project_id, mask.info.root_mask_id)

    # --- generation ------------------------------------------------------------------

    def generate(
        self,
        project_id: str,
        asset_id: str,
        *,
        text_region_id: str | None,
        custom_region: dict[str, Any] | None,
        params: ExtractionParams,
    ) -> TextMask:
        """Extract the text pixels of one region into a new generated mask (revision 0)."""
        asset = self._require_asset(project_id, asset_id)
        if (text_region_id is None) == (custom_region is None):
            raise InvalidInputError(
                "Give exactly one of text_region_id and custom_region", "invalid_region"
            )
        polygon = (
            self._region_polygon(asset, text_region_id)
            if text_region_id is not None
            else self._custom_polygon(custom_region or {})
        )
        image = self._load_rgb(asset)
        try:
            result = extract_text_mask(image, polygon, params)
        except TextMaskError as error:
            raise InvalidInputError(error.message, error.code) from error
        except GeometryError as error:
            raise InvalidInputError(str(error), "region_outside_image") from error

        mask_id = new_id()
        info = TextMaskInfo(
            asset_id=mask_id,
            project_id=project_id,
            source_asset_id=asset_id,
            root_mask_id=mask_id,
            text_region_id=text_region_id,
            operation=TextMaskOperation.GENERATE,
            method=params.method,
            parameters=params.to_dict(),
            region_polygon=polygon,
            provider_metadata={**ENGINE, **result.info},
        )
        return self._store_text_mask(
            asset, result.mask, info, origin=MaskOrigin.PROVIDER, revision=0, parent=None
        )

    # --- revisions -------------------------------------------------------------------

    def refine(self, project_id: str, mask_id: str, refine: RefineParams) -> TextMask:
        """Apply morphology to an existing binary mask; the result is a new revision."""
        parent = self._editable(project_id, mask_id)
        asset = self._require_asset(project_id, parent.mask.source_asset_id)
        pixels = self._load_mask(parent)
        try:
            refined = refine_mask(pixels, refine)
        except TextMaskError as error:
            raise InvalidInputError(error.message, error.code) from error
        info = self._child_info(
            parent,
            TextMaskOperation.REFINE,
            parameters={**parent.info.parameters, "refine_applied": asdict(refine)},
            provider_metadata={**ENGINE, "refined_from": parent.mask.asset_id},
        )
        return self._store_text_mask(
            asset,
            refined,
            info,
            origin=MaskOrigin.PROVIDER,
            revision=self._repo.next_revision(parent.info.root_mask_id),
            parent=parent.mask.asset_id,
        )

    def save_edit(self, project_id: str, mask_id: str, data: bytes) -> TextMask:
        """Store hand-edited pixels (PNG, image size, 0/255) as a new revision."""
        parent = self._editable(project_id, mask_id)
        asset = self._require_asset(project_id, parent.mask.source_asset_id)
        if not data:
            raise InvalidInputError("The uploaded file is empty", "empty_file")
        if len(data) > self._settings.max_upload_bytes:
            raise PayloadTooLargeError("The mask file is too large", "file_too_large")
        try:
            pixels = decode_uploaded_binary_mask(data, parent.mask.width, parent.mask.height)
        except MaskRejectedError as error:
            raise InvalidInputError(error.message, error.code) from error
        info = self._child_info(
            parent,
            TextMaskOperation.EDIT,
            parameters=parent.info.parameters,
            provider_metadata={"edited_from": parent.mask.asset_id},
        )
        return self._store_text_mask(
            asset,
            pixels,
            info,
            origin=MaskOrigin.USER_EDIT,
            revision=self._repo.next_revision(parent.info.root_mask_id),
            parent=parent.mask.asset_id,
        )

    # --- combination and soft masks --------------------------------------------------

    def combine(
        self, project_id: str, asset_id: str, mask_ids: list[str], operation: str
    ) -> TextMask:
        """Union (or intersection) of explicitly chosen binary text masks of one image.

        The result starts a new lineage; the inputs are untouched.
        """
        asset = self._require_asset(project_id, asset_id)
        if len(set(mask_ids)) != len(mask_ids):
            raise InvalidInputError("A mask can only be listed once", "duplicate_mask")
        if len(mask_ids) < 2:
            raise InvalidInputError("Select at least two masks to combine", "too_few_masks")
        sources: list[TextMask] = []
        for mask_id in mask_ids:
            source = self.get(project_id, mask_id)
            if source.mask.source_asset_id != asset_id:
                raise InvalidInputError(
                    "All masks must belong to the same image", "masks_from_different_images"
                )
            if source.mask.kind != MaskKind.BINARY:
                raise InvalidInputError("Only binary masks can be combined", "mask_not_editable")
            sources.append(source)
        try:
            merged = combine_masks([self._load_mask(source) for source in sources], operation)
        except ValueError as error:
            raise InvalidInputError(str(error), "invalid_combination") from error

        mask_id = new_id()
        info = TextMaskInfo(
            asset_id=mask_id,
            project_id=project_id,
            source_asset_id=asset_id,
            root_mask_id=mask_id,
            text_region_id=None,
            operation=TextMaskOperation.COMBINE,
            method=None,
            parameters={"operation": operation},
            region_polygon=None,
            provider_metadata={**ENGINE},
            source_mask_ids=list(mask_ids),
        )
        return self._store_text_mask(
            asset, merged, info, origin=MaskOrigin.PROVIDER, revision=0, parent=None
        )

    def make_soft_mask(self, project_id: str, mask_id: str, feather_px: float) -> TextMask:
        """Create a soft blending mask (Gaussian feather) from a binary mask.

        It is a separate artefact: the binary mask is not changed and the soft mask is
        not editable.
        """
        parent = self.get(project_id, mask_id)
        if parent.mask.kind != MaskKind.BINARY:
            raise InvalidInputError("A soft mask cannot be softened again", "mask_not_editable")
        asset = self._require_asset(project_id, parent.mask.source_asset_id)
        try:
            soft = soften(self._load_mask(parent), feather_px)
        except TextMaskError as error:
            raise InvalidInputError(error.message, error.code) from error
        new_mask_id = new_id()
        info = TextMaskInfo(
            asset_id=new_mask_id,
            project_id=project_id,
            source_asset_id=parent.mask.source_asset_id,
            root_mask_id=new_mask_id,
            text_region_id=parent.info.text_region_id,
            operation=TextMaskOperation.SOFTEN,
            method=None,
            parameters={"feather_px": feather_px, "kernel": "gaussian"},
            region_polygon=parent.info.region_polygon,
            provider_metadata={**ENGINE, "binary_mask_id": parent.mask.asset_id},
            source_mask_ids=[parent.mask.asset_id],
        )
        return self._store_text_mask(
            asset,
            soft,
            info,
            origin=MaskOrigin.PROVIDER,
            revision=0,
            parent=parent.mask.asset_id,
            kind=MaskKind.SOFT,
        )

    # --- helpers ---------------------------------------------------------------------

    def _require_asset(self, project_id: str, asset_id: str) -> Asset:
        asset = self._assets.get(project_id, asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        if asset.kind == AssetKind.MASK:
            raise InvalidInputError("A mask has no text to extract", "invalid_source_asset")
        return asset

    def _editable(self, project_id: str, mask_id: str) -> TextMask:
        found = self.get(project_id, mask_id)
        if found.mask.kind != MaskKind.BINARY:
            raise InvalidInputError("Only binary masks can be revised", "mask_not_editable")
        return found

    def _region_polygon(self, asset: Asset, region_id: str) -> Polygon:
        region = self._ocr.get_region_by_id(region_id)
        if region is None or region.source_asset_id != asset.id:
            raise NotFoundError("Text region not found", "text_region_not_found")
        correction = region.correction
        if correction is not None and correction.polygon:
            return [(float(x), float(y)) for x, y in correction.polygon]
        if correction is not None and correction.bounding_box is not None:
            box = correction.bounding_box
            return box_polygon(box.x, box.y, box.width, box.height)
        return [(float(x), float(y)) for x, y in region.polygon]

    @staticmethod
    def _custom_polygon(region: dict[str, Any]) -> Polygon:
        given = [key for key in ("polygon", "bounding_box", "rotated_box") if region.get(key)]
        if len(given) != 1:
            raise InvalidInputError(
                "A custom region needs exactly one of polygon, bounding_box, rotated_box",
                "invalid_region",
            )
        try:
            if given[0] == "polygon":
                return normalize_polygon(region["polygon"])
            if given[0] == "bounding_box":
                box = region["bounding_box"]
                return box_polygon(box["x"], box["y"], box["width"], box["height"])
            rotated = region["rotated_box"]
            return rotated_box_polygon(
                rotated["center_x"],
                rotated["center_y"],
                rotated["width"],
                rotated["height"],
                rotated["angle_degrees"],
            )
        except GeometryError as error:
            raise InvalidInputError(str(error), "invalid_region") from error

    def _load_rgb(self, asset: Asset) -> np.ndarray:
        path = self._storage.resolve(asset.storage_path)
        if not path.is_file():
            raise NotFoundError("Asset file is missing", "asset_file_missing")
        try:
            return np.array(load_oriented(path).convert("RGB"), dtype=np.uint8)
        except (OSError, ValueError) as error:
            raise InvalidInputError("The source image could not be read", "image_unreadable") from error

    def _load_mask(self, mask: TextMask) -> np.ndarray:
        asset = self._assets.get(mask.mask.project_id, mask.mask.asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        path = self._storage.resolve(asset.storage_path)
        if not path.is_file():
            raise NotFoundError("Asset file is missing", "asset_file_missing")
        return decode_mask_png(path.read_bytes())

    @staticmethod
    def _child_info(
        parent: TextMask,
        operation: TextMaskOperation,
        *,
        parameters: dict[str, Any],
        provider_metadata: dict[str, Any],
    ) -> TextMaskInfo:
        return TextMaskInfo(
            asset_id=new_id(),
            project_id=parent.info.project_id,
            source_asset_id=parent.info.source_asset_id,
            root_mask_id=parent.info.root_mask_id,
            text_region_id=parent.info.text_region_id,
            operation=operation,
            method=parent.info.method,
            parameters=parameters,
            region_polygon=parent.info.region_polygon,
            provider_metadata=provider_metadata,
            source_mask_ids=[parent.mask.asset_id],
        )

    def _store_text_mask(
        self,
        asset: Asset,
        pixels: np.ndarray,
        info: TextMaskInfo,
        *,
        origin: MaskOrigin,
        revision: int,
        parent: str | None,
        kind: MaskKind = MaskKind.BINARY,
    ) -> TextMask:
        mask = self._store.store_mask(
            project_id=info.project_id,
            source_asset_id=asset.id,
            parent_asset_id=parent or asset.id,
            run_id=None,
            parent_mask_id=parent,
            mask=pixels,
            origin=origin,
            revision=revision,
            score=None,
            provenance={
                "operation": f"text_mask_{info.operation.value}",
                "text_region_id": info.text_region_id,
                "method": info.method,
            },
            kind=kind,
            asset_id=info.asset_id,
            in_transaction=lambda: self._repo.insert(info),
        )
        return TextMask(mask=mask, info=info)
