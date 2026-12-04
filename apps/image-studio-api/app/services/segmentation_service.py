import io
import logging
import sqlite3
import time
from dataclasses import asdict
from typing import Any

import numpy as np
from PIL import Image

from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError, PayloadTooLargeError
from app.domain.models import Asset, AssetKind
from app.domain.ocr import OcrRunStatus as RunStatus
from app.domain.segmentation import Mask, MaskKind, MaskOrigin, SegmentationRun
from app.processing.compositing import apply_mask_as_alpha
from app.processing.image_loading import load_oriented
from app.processing.masks import MaskRejectedError, decode_mask_png, decode_uploaded_binary_mask
from app.processing.prompts import PromptError, validate_prompts
from app.providers.segmentation.base import (
    ProviderFailedError,
    ProviderOutputError,
    ProviderUnavailableError,
    SegmentationConfig,
    as_binary_mask,
)
from app.providers.segmentation.holder import SegmentationProviderHolder
from app.repositories.asset_repository import AssetRepository
from app.repositories.segmentation_repository import SegmentationRepository
from app.services.clock import new_id, utc_now
from app.services.mask_store import DerivedAssetStore
from app.storage import database
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)

REMOVE_BACKGROUND = "remove_background"


class SegmentationService:
    def __init__(
        self,
        connection: sqlite3.Connection,
        storage: FileStorage,
        holder: SegmentationProviderHolder,
        settings: Settings,
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._holder = holder
        self._settings = settings
        self._assets = AssetRepository(connection)
        self._repo = SegmentationRepository(connection)
        self._store = DerivedAssetStore(connection, storage)

    # --- runs -------------------------------------------------------------------

    def start_run(
        self,
        project_id: str,
        asset_id: str,
        points: list[dict[str, Any]],
        box: dict[str, Any] | None,
        config: SegmentationConfig,
    ) -> SegmentationRun:
        """Validate the prompts and record a queued run; processing is asynchronous."""
        asset = self._assets.get(project_id, asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        if asset.kind == AssetKind.MASK:
            raise InvalidInputError("A mask cannot be segmented", "invalid_source_asset")
        try:
            prompts = validate_prompts(
                points, box, asset.width, asset.height, self._holder.capabilities
            )
        except PromptError as error:
            raise InvalidInputError(error.message, error.code) from error
        run = SegmentationRun(
            id=new_id(),
            project_id=project_id,
            source_asset_id=asset_id,
            provider=self._holder.name,
            model_id=self._holder.model_id,
            prompts=prompts,
            config=asdict(config),
            status=RunStatus.QUEUED,
            created_at=utc_now(),
        )
        with transaction(self._connection):
            self._repo.insert_run(run)
        return run

    def list_runs(self, project_id: str, asset_id: str) -> list[SegmentationRun]:
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return self._repo.list_runs(project_id, asset_id)

    def get_run(self, project_id: str, run_id: str) -> SegmentationRun:
        run = self._repo.get_run(project_id, run_id)
        if run is None:
            raise NotFoundError("Segmentation run not found", "segmentation_run_not_found")
        return run

    # --- masks ------------------------------------------------------------------

    def list_masks_for_run(self, project_id: str, run_id: str) -> list[Mask]:
        self.get_run(project_id, run_id)
        return self._repo.list_masks_for_run(run_id)

    def list_masks_for_asset(self, project_id: str, asset_id: str) -> list[Mask]:
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return self._repo.list_masks_for_asset(project_id, asset_id)

    def get_mask(self, project_id: str, mask_id: str) -> Mask:
        mask = self._repo.get_mask(project_id, mask_id)
        if mask is None:
            raise NotFoundError("Mask not found", "mask_not_found")
        return mask

    def save_revision(self, project_id: str, mask_id: str, data: bytes) -> Mask:
        """Store an edited mask as a new revision; the parent mask stays untouched."""
        parent = self.get_mask(project_id, mask_id)
        if self._repo.is_text_mask(mask_id):
            raise ConflictError(
                "This is a text mask; revise it through the text-masks API", "mask_is_text_mask"
            )
        if parent.kind != MaskKind.BINARY:
            raise InvalidInputError("Only binary masks can be revised", "mask_not_editable")
        if not data:
            raise InvalidInputError("The uploaded file is empty", "empty_file")
        if len(data) > self._settings.max_upload_bytes:
            raise PayloadTooLargeError("The mask file is too large", "file_too_large")
        try:
            mask = decode_uploaded_binary_mask(data, parent.width, parent.height)
        except MaskRejectedError as error:
            raise InvalidInputError(error.message, error.code) from error

        revision = (
            self._repo.latest_revision(parent.run_id) + 1 if parent.run_id else parent.revision + 1
        )
        return self._store.store_mask(
            project_id=project_id,
            source_asset_id=parent.source_asset_id,
            parent_asset_id=parent.asset_id,
            run_id=parent.run_id,
            parent_mask_id=parent.asset_id,
            mask=mask,
            origin=MaskOrigin.USER_EDIT,
            revision=revision,
            score=None,
            provenance={"operation": "mask_revision", "edited_from": parent.asset_id},
        )

    # --- transparent foreground -------------------------------------------------

    def generate_foreground(self, project_id: str, mask_id: str) -> tuple[Asset, bool]:
        """Create (or return the existing) transparent PNG made from a mask.

        Returns the asset and whether it was newly created.
        """
        mask = self.get_mask(project_id, mask_id)
        existing = self._repo.find_derivation(REMOVE_BACKGROUND, mask_id)
        if existing is not None:
            asset = self._assets.get(project_id, existing.asset_id)
            if asset is not None:
                return asset, False

        source = self._assets.get(project_id, mask.source_asset_id)
        mask_asset = self._assets.get(project_id, mask.asset_id)
        if source is None or mask_asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        source_path = self._storage.resolve(source.storage_path)
        mask_path = self._storage.resolve(mask_asset.storage_path)
        if not source_path.is_file() or not mask_path.is_file():
            raise NotFoundError("Asset file is missing", "asset_file_missing")

        image = load_oriented(source_path)
        mask_pixels = decode_mask_png(mask_path.read_bytes())
        if image.size != (mask.width, mask.height):
            raise ConflictError(
                "The mask no longer matches the source image size", "mask_size_mismatch"
            )
        cutout = apply_mask_as_alpha(image, mask_pixels)
        buffer = io.BytesIO()
        cutout.save(buffer, format="PNG", optimize=True)
        stem = source.original_filename.rsplit(".", 1)[0] or "image"
        asset = self._store.store_derived_image(
            project_id=project_id,
            source_asset_id=source.id,
            mask_asset_id=mask.asset_id,
            operation=REMOVE_BACKGROUND,
            parameters={"mask_revision": mask.revision, "mask_kind": mask.kind.value},
            png_data=buffer.getvalue(),
            width=image.width,
            height=image.height,
            filename=f"{stem}-foreground.png",
        )
        return asset, True


def execute_segmentation_run(
    settings: Settings, holder: SegmentationProviderHolder, run_id: str
) -> None:
    """Process a queued run. Never raises: failures are stored on the run."""
    connection = database.connect(settings.database_path)
    try:
        _execute(connection, FileStorage(settings.data_dir), holder, run_id)
    except Exception:
        logger.exception("Segmentation run %s crashed outside the guarded section", run_id)
    finally:
        connection.close()


def _execute(
    connection: sqlite3.Connection,
    storage: FileStorage,
    holder: SegmentationProviderHolder,
    run_id: str,
) -> None:
    repo = SegmentationRepository(connection)
    run = repo.get_run_by_id(run_id)
    if run is None or run.status != RunStatus.QUEUED:
        return
    asset = AssetRepository(connection).get(run.project_id, run.source_asset_id)
    started = time.perf_counter()
    with transaction(connection):
        repo.mark_running(run_id, utc_now())

    def fail(code: str, message: str) -> None:
        with transaction(connection):
            repo.mark_failed(
                run_id,
                error_code=code,
                error_message=message,
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
            )

    if asset is None:
        fail("asset_not_found", "The source asset no longer exists")
        return
    try:
        image = load_oriented(storage.resolve(asset.storage_path)).convert("RGB")
        width, height = image.size
        with holder.acquire() as provider:
            output = provider.segment(
                image,
                run.prompts,
                SegmentationConfig(**run.config),
                image_key=asset.sha256,
            )
        pixels: np.ndarray = as_binary_mask(output.mask, width, height)
    except ProviderUnavailableError as error:
        logger.warning("Segmentation provider unavailable: %s", error)
        fail("segmentation_provider_unavailable", str(error))
        return
    except ProviderFailedError:
        logger.exception("Segmentation provider failed for run %s", run_id)
        fail("segmentation_provider_failed", "The segmentation engine failed on this image")
        return
    except ProviderOutputError as error:
        logger.error("Segmentation provider returned an invalid mask for %s: %s", run_id, error)
        fail("segmentation_invalid_output", "The segmentation engine returned an invalid mask")
        return
    except (OSError, ValueError):
        logger.exception("Could not read source image for run %s", run_id)
        fail("image_unreadable", "The source image could not be read")
        return
    except Exception:
        logger.exception("Unexpected segmentation failure for run %s", run_id)
        fail("segmentation_unexpected_error", "Segmentation failed unexpectedly")
        return

    try:
        score = output.score if output.score is None else min(max(float(output.score), 0.0), 1.0)
        DerivedAssetStore(connection, storage).store_mask(
            project_id=run.project_id,
            source_asset_id=run.source_asset_id,
            parent_asset_id=run.source_asset_id,
            run_id=run_id,
            parent_mask_id=None,
            mask=pixels,
            origin=MaskOrigin.PROVIDER,
            revision=0,
            score=score,
            provenance={
                "operation": "segmentation",
                "provider": run.provider,
                "model_id": output.model_id,
                "run_id": run_id,
                "config": run.config,
            },
        )
        with transaction(connection):
            repo.mark_succeeded(
                run_id,
                model_id=output.model_id,
                image_width=width,
                image_height=height,
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
                provider_metadata=output.metadata,
            )
    except Exception:
        logger.exception("Could not store the mask for run %s", run_id)
        fail("segmentation_storage_failed", "The mask could not be saved")


def recover_interrupted_segmentation_runs(settings: Settings) -> None:
    connection = database.connect(settings.database_path)
    try:
        with transaction(connection):
            SegmentationRepository(connection).fail_unfinished_runs(utc_now())
    finally:
        connection.close()
