import logging
import sqlite3
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from app.core.config import Settings
from app.core.errors import InvalidInputError, NotFoundError
from app.domain.ocr import OcrRun, OcrRunStatus, RegionCorrection, TextRegion
from app.processing.geometry import (
    GeometryError,
    ResizeTransform,
    inference_size,
    normalize_polygon,
    polygon_bounding_box,
)
from app.processing.ocr_normalization import normalize_detections
from app.providers.ocr.base import (
    OcrConfig,
    ProviderFailedError,
    ProviderOutputError,
    ProviderUnavailableError,
)
from app.providers.ocr.holder import OcrProviderHolder
from app.repositories.asset_repository import AssetRepository
from app.repositories.ocr_repository import OcrRepository
from app.services.clock import new_id, utc_now
from app.storage import database
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)

MAX_CORRECTED_TEXT_LENGTH = 5000


class OcrService:
    def __init__(
        self, connection: sqlite3.Connection, storage: FileStorage, holder: OcrProviderHolder
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._holder = holder
        self._assets = AssetRepository(connection)
        self._ocr = OcrRepository(connection)

    # --- runs -------------------------------------------------------------------

    def start_run(self, project_id: str, asset_id: str, config: OcrConfig) -> OcrRun:
        """Record a queued run for the asset. Processing happens in ``execute_ocr_run``."""
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        run = OcrRun(
            id=new_id(),
            project_id=project_id,
            source_asset_id=asset_id,
            provider=self._holder.name,
            model_id=None,
            config=asdict(config),
            status=OcrRunStatus.QUEUED,
            created_at=utc_now(),
        )
        with transaction(self._connection):
            self._ocr.insert_run(run)
        return run

    def list_runs(self, project_id: str, asset_id: str) -> list[OcrRun]:
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return self._ocr.list_runs(project_id, asset_id)

    def get_run(self, project_id: str, run_id: str) -> OcrRun:
        run = self._ocr.get_run(project_id, run_id)
        if run is None:
            raise NotFoundError("OCR run not found", "ocr_run_not_found")
        return run

    # --- regions ----------------------------------------------------------------

    def list_regions(self, project_id: str, run_id: str) -> list[TextRegion]:
        self.get_run(project_id, run_id)
        return self._ocr.list_regions(run_id)

    def get_region(self, project_id: str, run_id: str, region_id: str) -> TextRegion:
        self.get_run(project_id, run_id)
        region = self._ocr.get_region(run_id, region_id)
        if region is None:
            raise NotFoundError("Text region not found", "text_region_not_found")
        return region

    def correct_region(
        self, project_id: str, run_id: str, region_id: str, changes: dict[str, Any]
    ) -> TextRegion:
        """Apply user corrections (``text`` and/or ``polygon``); ``None`` clears one.

        Raw OCR output is never modified: corrections live in separate columns.
        """
        with transaction(self._connection):
            run = self.get_run(project_id, run_id)
            region = self.get_region(project_id, run_id, region_id)
            current = region.correction
            text = current.text if current else None
            polygon = current.polygon if current else None
            box = current.bounding_box if current else None

            if "text" in changes:
                text = self._validate_text(changes["text"])
            if "polygon" in changes:
                polygon, box = self._validate_polygon(changes["polygon"], run)

            if text is None and polygon is None:
                self._ocr.save_correction(region_id, None)
            else:
                self._ocr.save_correction(
                    region_id, RegionCorrection(text, polygon, box, utc_now())
                )
        return self.get_region(project_id, run_id, region_id)

    @staticmethod
    def _validate_text(value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str) or not value.strip():
            raise InvalidInputError("Corrected text cannot be empty", "invalid_text")
        if len(value) > MAX_CORRECTED_TEXT_LENGTH:
            raise InvalidInputError("Corrected text is too long", "invalid_text")
        return value.strip()

    @staticmethod
    def _validate_polygon(value: Any, run: OcrRun) -> tuple[Any, Any]:
        if value is None:
            return None, None
        if run.image_width is None or run.image_height is None:
            raise InvalidInputError("The OCR run has no image dimensions", "invalid_polygon")
        try:
            polygon = normalize_polygon(value)
            if any(
                not (0 <= x <= run.image_width and 0 <= y <= run.image_height)
                for x, y in polygon
            ):
                raise InvalidInputError(
                    "Polygon points must lie inside the image", "polygon_out_of_bounds"
                )
            box = polygon_bounding_box(polygon, run.image_width, run.image_height)
        except GeometryError as error:
            raise InvalidInputError(str(error), "invalid_polygon") from error
        return polygon, box


def _load_oriented_rgb(path: Path) -> Image.Image:
    """Load the image the way a browser shows it (EXIF orientation applied), as RGB."""
    with Image.open(path) as image:
        oriented = ImageOps.exif_transpose(image)
        return oriented.convert("RGB")


def execute_ocr_run(settings: Settings, holder: OcrProviderHolder, run_id: str) -> None:
    """Process a queued run to completion. Never raises: failures are stored on the run."""
    connection = database.connect(settings.database_path)
    try:
        _execute(connection, FileStorage(settings.data_dir), holder, run_id)
    except Exception:
        logger.exception("OCR run %s crashed outside the guarded section", run_id)
    finally:
        connection.close()


def _execute(
    connection: sqlite3.Connection,
    storage: FileStorage,
    holder: OcrProviderHolder,
    run_id: str,
) -> None:
    repository = OcrRepository(connection)
    run = repository.get_run_by_id(run_id)
    if run is None or run.status != OcrRunStatus.QUEUED:
        return
    asset = AssetRepository(connection).get(run.project_id, run.source_asset_id)
    started = time.perf_counter()
    with transaction(connection):
        repository.mark_running(run_id, utc_now())

    def fail(code: str, message: str) -> None:
        with transaction(connection):
            repository.mark_failed(
                run_id,
                error_code=code,
                error_message=message,
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
            )

    if asset is None:
        fail("asset_not_found", "The source asset no longer exists")
        return
    config = OcrConfig(**run.config)
    try:
        image = _load_oriented_rgb(storage.resolve(asset.storage_path))
        width, height = image.size
        inference_width, inference_height = inference_size(width, height, config.max_inference_side)
        transform = ResizeTransform(width, height, inference_width, inference_height)
        inference_image = (
            image
            if (inference_width, inference_height) == (width, height)
            else image.resize((inference_width, inference_height), Image.Resampling.LANCZOS)
        )
        result = holder.recognize(inference_image, config)
        normalized = normalize_detections(result.detections, transform)
    except ProviderUnavailableError as error:
        logger.warning("OCR provider unavailable: %s", error)
        fail("ocr_provider_unavailable", str(error))
        return
    except ProviderFailedError:
        logger.exception("OCR provider failed for run %s", run_id)
        fail("ocr_provider_failed", "The OCR engine failed to process the image")
        return
    except ProviderOutputError as error:
        logger.error("OCR provider returned invalid output for run %s: %s", run_id, error)
        fail("ocr_invalid_output", "The OCR engine returned an unexpected result")
        return
    except (OSError, ValueError):
        logger.exception("Could not read source image for run %s", run_id)
        fail("image_unreadable", "The source image could not be read")
        return
    except Exception:
        logger.exception("Unexpected OCR failure for run %s", run_id)
        fail("ocr_unexpected_error", "OCR failed unexpectedly")
        return

    try:
        with transaction(connection):
            for region in normalized.regions:
                repository.insert_region(
                    TextRegion(
                        id=new_id(),
                        run_id=run_id,
                        source_asset_id=run.source_asset_id,
                        reading_order=region.reading_order,
                        text=region.text,
                        polygon=region.polygon,
                        bounding_box=region.bounding_box,
                        detection_confidence=region.detection_confidence,
                        recognition_confidence=region.recognition_confidence,
                        rotation_degrees=region.rotation_degrees,
                        language=region.language or config.language,
                    )
                )
            repository.mark_succeeded(
                run_id,
                model_id=result.model_id,
                image_width=width,
                image_height=height,
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
                warnings=normalized.warnings,
                provider_metadata=result.metadata,
            )
    except Exception:
        logger.exception("Could not store OCR results for run %s", run_id)
        fail("ocr_storage_failed", "The OCR results could not be saved")


def recover_interrupted_runs(settings: Settings) -> None:
    """Mark runs left queued/running by a previous server process as failed."""
    connection = database.connect(settings.database_path)
    try:
        with transaction(connection):
            OcrRepository(connection).fail_unfinished_runs(utc_now())
    finally:
        connection.close()
