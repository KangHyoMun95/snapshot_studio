import io
import logging
import sqlite3
import time
from dataclasses import asdict

import numpy as np
from PIL import Image

from app.core.config import Settings
from app.core.errors import InvalidInputError, NotFoundError
from app.domain.models import Asset, AssetKind
from app.domain.reconstruction import ReconstructionRun, RunStatus
from app.domain.segmentation import MaskKind
from app.processing.image_loading import load_oriented
from app.processing.masks import decode_mask_png, count_selected
from app.processing.reconstruction import (
    composite,
    crop,
    expand_mask,
    processing_region,
    union_masks,
)
from app.providers.reconstruction.base import (
    ProviderFailedError,
    ProviderOutputError,
    ProviderUnavailableError,
    ReconstructionConfig,
    as_rgb_crop,
)
from app.providers.reconstruction.registry import ReconstructionRegistry
from app.repositories.asset_repository import AssetRepository
from app.repositories.reconstruction_repository import ReconstructionRepository
from app.repositories.segmentation_repository import SegmentationRepository
from app.services.clock import new_id, utc_now
from app.services.mask_store import DerivedAssetStore
from app.storage import database
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)

OPERATION = "text_removal"
MAX_MASKS = 64
MAX_COMPARE = 8
MAX_INPAINT_RADIUS = 50
MAX_REGION_PADDING = 512


def validate_config(config: ReconstructionConfig, registry: ReconstructionRegistry) -> None:
    holder = registry.get(config.provider)
    if holder is None:
        raise InvalidInputError(f"Unknown provider: {config.provider}", "unknown_provider")
    if config.method not in holder.methods:
        raise InvalidInputError(
            f"Provider {config.provider} has no method {config.method}", "unknown_method"
        )
    if not 1 <= config.inpaint_radius <= MAX_INPAINT_RADIUS:
        raise InvalidInputError(
            f"inpaint_radius must be in 1..{MAX_INPAINT_RADIUS}", "invalid_parameters"
        )
    if not 0 <= config.mask_expand_px <= 64:
        raise InvalidInputError("mask_expand_px must be in 0..64", "invalid_parameters")
    if not 0 <= config.region_padding_px <= MAX_REGION_PADDING:
        raise InvalidInputError(
            f"region_padding_px must be in 0..{MAX_REGION_PADDING}", "invalid_parameters"
        )
    if not 0 <= config.feather_px <= 64:
        raise InvalidInputError("feather_px must be in 0..64", "invalid_parameters")


class ReconstructionService:
    def __init__(
        self,
        connection: sqlite3.Connection,
        storage: FileStorage,
        registry: ReconstructionRegistry,
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._registry = registry
        self._assets = AssetRepository(connection)
        self._masks = SegmentationRepository(connection)
        self._repo = ReconstructionRepository(connection)

    def start_runs(
        self,
        project_id: str,
        asset_id: str,
        mask_ids: list[str],
        configs: list[ReconstructionConfig],
    ) -> list[ReconstructionRun]:
        """Validate the request and record one queued run per configuration.

        Several configurations started together share a ``group_id`` so that they can be
        compared. Processing is asynchronous.
        """
        asset = self._assets.get(project_id, asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        if asset.kind == AssetKind.MASK:
            raise InvalidInputError("A mask cannot be reconstructed", "invalid_source_asset")
        if not configs or len(configs) > MAX_COMPARE:
            raise InvalidInputError(
                f"Give between 1 and {MAX_COMPARE} configurations", "invalid_parameters"
            )
        for config in configs:
            validate_config(config, self._registry)
        if not mask_ids or len(set(mask_ids)) != len(mask_ids) or len(mask_ids) > MAX_MASKS:
            raise InvalidInputError(
                f"Give 1..{MAX_MASKS} distinct mask ids", "invalid_masks"
            )
        mask = self._load_union(project_id, asset, mask_ids)
        if count_selected(mask) == 0:
            raise InvalidInputError("The selected mask is empty: nothing to remove", "empty_mask")

        group_id = new_id() if len(configs) > 1 else None
        runs = [
            ReconstructionRun(
                id=new_id(),
                project_id=project_id,
                source_asset_id=asset_id,
                mask_asset_ids=list(mask_ids),
                provider=config.provider,
                method=config.method,
                model_id=getattr(self._registry.get(config.provider), "model_id", None),
                config=asdict(config),
                status=RunStatus.QUEUED,
                created_at=utc_now(),
                group_id=group_id,
            )
            for config in configs
        ]
        with transaction(self._connection):
            for run in runs:
                self._repo.insert_run(run)
        return runs

    def list_runs(self, project_id: str, asset_id: str) -> list[ReconstructionRun]:
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return self._repo.list_runs(project_id, asset_id)

    def get_run(self, project_id: str, run_id: str) -> ReconstructionRun:
        run = self._repo.get_run(project_id, run_id)
        if run is None:
            raise NotFoundError("Reconstruction run not found", "reconstruction_run_not_found")
        return run

    def _load_union(self, project_id: str, asset: Asset, mask_ids: list[str]) -> np.ndarray:
        return load_mask_union(
            self._masks, self._assets, self._storage, project_id, asset, mask_ids
        )


def load_mask_union(
    masks: SegmentationRepository,
    assets: AssetRepository,
    storage: FileStorage,
    project_id: str,
    asset: Asset,
    mask_ids: list[str],
) -> np.ndarray:
    """Union of binary masks that belong to ``asset`` and have its size."""
    pixels: list[np.ndarray] = []
    for mask_id in mask_ids:
        mask = masks.get_mask(project_id, mask_id)
        if mask is None:
            raise NotFoundError("Mask not found", "mask_not_found")
        if mask.source_asset_id != asset.id:
            raise InvalidInputError("The mask belongs to another image", "mask_wrong_image")
        if mask.kind != MaskKind.BINARY:
            raise InvalidInputError("Only binary masks can be used", "mask_not_binary")
        if (mask.width, mask.height) != (asset.width, asset.height):
            raise InvalidInputError("The mask size differs from the image", "mask_wrong_size")
        mask_asset = assets.get(project_id, mask_id)
        path = storage.resolve(mask_asset.storage_path) if mask_asset else None
        if path is None or not path.is_file():
            raise NotFoundError("Asset file is missing", "asset_file_missing")
        pixels.append(decode_mask_png(path.read_bytes()))
    return union_masks(pixels)


def _split_alpha(image: Image.Image) -> tuple[np.ndarray, np.ndarray | None]:
    """RGB pixels and, when the image really has transparency, its alpha channel."""
    if "A" in image.getbands() or "transparency" in image.info:
        rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
        alpha = rgba[..., 3]
        return np.ascontiguousarray(rgba[..., :3]), None if (alpha == 255).all() else alpha
    return np.array(image.convert("RGB"), dtype=np.uint8), None


def execute_reconstruction_run(
    settings: Settings, registry: ReconstructionRegistry, run_id: str
) -> None:
    """Process a queued run. Never raises: failures are stored on the run."""
    connection = database.connect(settings.database_path)
    try:
        _execute(connection, FileStorage(settings.data_dir), registry, run_id)
    except Exception:
        logger.exception("Reconstruction run %s crashed outside the guarded section", run_id)
    finally:
        connection.close()


def _execute(
    connection: sqlite3.Connection,
    storage: FileStorage,
    registry: ReconstructionRegistry,
    run_id: str,
) -> None:
    repo = ReconstructionRepository(connection)
    run = repo.get_run_by_id(run_id)
    if run is None or run.status != RunStatus.QUEUED:
        return
    assets = AssetRepository(connection)
    asset = assets.get(run.project_id, run.source_asset_id)
    started = time.perf_counter()
    with transaction(connection):
        repo.mark_running(run_id, utc_now())

    def elapsed() -> int:
        return round((time.perf_counter() - started) * 1000)

    def fail(code: str, message: str) -> None:
        with transaction(connection):
            repo.mark_failed(
                run_id,
                error_code=code,
                error_message=message,
                finished_at=utc_now(),
                duration_ms=elapsed(),
            )

    holder = registry.get(run.provider)
    if asset is None:
        fail("asset_not_found", "The source asset no longer exists")
        return
    if holder is None:
        fail("reconstruction_provider_unavailable", f"Provider {run.provider} is not available")
        return
    try:
        config = ReconstructionConfig(**run.config)
        source_image = load_oriented(storage.resolve(asset.storage_path))
        rgb, alpha = _split_alpha(source_image)
        height, width = rgb.shape[:2]
        mask = load_mask_union(
            SegmentationRepository(connection),
            assets,
            storage,
            run.project_id,
            asset,
            run.mask_asset_ids,
        )
        expanded = expand_mask(mask, config.mask_expand_px)
        region = processing_region(expanded, config.region_padding_px)
        if region is None:
            fail("empty_mask", "The selected mask is empty: nothing to remove")
            return
        with holder.acquire() as provider:
            output = provider.reconstruct(crop(rgb, region), crop(expanded, region), region, config)
        filled = as_rgb_crop(output.image, region.height, region.width)
        result = composite(rgb, filled, expanded, region, config.feather_px)
    except ProviderUnavailableError as error:
        logger.warning("Reconstruction provider unavailable: %s", error)
        fail("reconstruction_provider_unavailable", str(error))
        return
    except ProviderFailedError:
        logger.exception("Reconstruction provider failed for run %s", run_id)
        fail("reconstruction_provider_failed", "The reconstruction engine failed on this image")
        return
    except ProviderOutputError as error:
        logger.error("Reconstruction provider returned invalid output for %s: %s", run_id, error)
        fail("reconstruction_invalid_output", "The reconstruction engine returned an invalid image")
        return
    except InvalidInputError as error:
        fail(error.code, error.message)
        return
    except NotFoundError as error:
        fail(error.code, error.message)
        return
    except (OSError, ValueError):
        logger.exception("Could not prepare run %s", run_id)
        fail("image_unreadable", "The source image or mask could not be read")
        return
    except Exception:
        logger.exception("Unexpected reconstruction failure for run %s", run_id)
        fail("reconstruction_unexpected_error", "Reconstruction failed unexpectedly")
        return

    try:
        if alpha is not None:  # transparency is not part of the estimate: keep it as it was
            out_image = Image.fromarray(np.dstack([result, alpha]), "RGBA")
        else:
            out_image = Image.fromarray(result, "RGB")
        buffer = io.BytesIO()
        out_image.save(buffer, format="PNG", optimize=True)
        stem = asset.original_filename.rsplit(".", 1)[0] or "image"
        duration = elapsed()

        def link_output(output_asset_id: str) -> None:
            repo.mark_succeeded(
                run_id,
                model_id=output.model_id or run.model_id,
                image_width=width,
                image_height=height,
                region=region,
                masked_pixels=int((expanded == 255).sum()),
                output_asset_id=output_asset_id,
                finished_at=utc_now(),
                duration_ms=duration,
                provider_metadata=output.metadata,
                diagnostics=output.diagnostics,
            )

        DerivedAssetStore(connection, storage).store_derived_image(
            project_id=run.project_id,
            source_asset_id=run.source_asset_id,
            mask_asset_id=run.mask_asset_ids[0],
            operation=OPERATION,
            parameters={
                "run_id": run_id,
                "mask_asset_ids": run.mask_asset_ids,
                "provider": run.provider,
                "method": run.method,
                "config": run.config,
            },
            png_data=buffer.getvalue(),
            width=width,
            height=height,
            filename=f"{stem}-{run.method}-textless.png",
            kind=AssetKind.RECONSTRUCTION,
            in_transaction=link_output,
        )
    except Exception:
        logger.exception("Could not store the reconstruction for run %s", run_id)
        fail("reconstruction_storage_failed", "The result could not be saved")


def recover_interrupted_reconstruction_runs(settings: Settings) -> None:
    connection = database.connect(settings.database_path)
    try:
        with transaction(connection):
            ReconstructionRepository(connection).fail_unfinished_runs(utc_now())
    finally:
        connection.close()
