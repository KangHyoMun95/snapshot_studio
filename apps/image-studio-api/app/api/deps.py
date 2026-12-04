import sqlite3
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request

from app.core.config import Settings
from app.providers.ocr.holder import OcrProviderHolder
from app.services.asset_service import AssetService
from app.providers.segmentation.holder import SegmentationProviderHolder
from app.services.ocr_service import OcrService
from app.services.segmentation_service import SegmentationService
from app.providers.reconstruction.registry import ReconstructionRegistry
from app.services.reconstruction_service import ReconstructionService
from app.services.font_catalog import FontCatalog
from app.services.text_mask_service import TextMaskService
from app.services.typography_service import TypographyService
from app.services.project_service import ProjectService
from app.storage import database
from app.storage.filesystem import FileStorage


def get_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_connection(
    settings: Annotated[Settings, Depends(get_settings)],
) -> Iterator[sqlite3.Connection]:
    connection = database.connect(settings.database_path)
    try:
        yield connection
    finally:
        connection.close()


def get_storage(settings: Annotated[Settings, Depends(get_settings)]) -> FileStorage:
    return FileStorage(settings.data_dir)


def get_project_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
) -> ProjectService:
    return ProjectService(connection, storage)


def get_asset_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AssetService:
    return AssetService(connection, storage, settings)


ProjectServiceDep = Annotated[ProjectService, Depends(get_project_service)]
AssetServiceDep = Annotated[AssetService, Depends(get_asset_service)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def get_ocr_holder(request: Request) -> OcrProviderHolder:
    holder: OcrProviderHolder = request.app.state.ocr_holder
    return holder


def get_ocr_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    holder: Annotated[OcrProviderHolder, Depends(get_ocr_holder)],
) -> OcrService:
    return OcrService(connection, storage, holder)


OcrServiceDep = Annotated[OcrService, Depends(get_ocr_service)]
OcrHolderDep = Annotated[OcrProviderHolder, Depends(get_ocr_holder)]


def get_segmentation_holder(request: Request) -> SegmentationProviderHolder:
    holder: SegmentationProviderHolder = request.app.state.segmentation_holder
    return holder


def get_segmentation_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    holder: Annotated[SegmentationProviderHolder, Depends(get_segmentation_holder)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SegmentationService:
    return SegmentationService(connection, storage, holder, settings)


SegServiceDep = Annotated[SegmentationService, Depends(get_segmentation_service)]
SegHolderDep = Annotated[SegmentationProviderHolder, Depends(get_segmentation_holder)]


def get_text_mask_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TextMaskService:
    return TextMaskService(connection, storage, settings)


TextMaskServiceDep = Annotated[TextMaskService, Depends(get_text_mask_service)]


def get_reconstruction_registry(request: Request) -> ReconstructionRegistry:
    registry: ReconstructionRegistry = request.app.state.reconstruction_registry
    return registry


def get_reconstruction_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    registry: Annotated[ReconstructionRegistry, Depends(get_reconstruction_registry)],
) -> ReconstructionService:
    return ReconstructionService(connection, storage, registry)


ReconServiceDep = Annotated[ReconstructionService, Depends(get_reconstruction_service)]
ReconRegistryDep = Annotated[ReconstructionRegistry, Depends(get_reconstruction_registry)]


def get_font_catalog(request: Request) -> FontCatalog:
    catalog: FontCatalog = request.app.state.font_catalog
    return catalog


FontCatalogDep = Annotated[FontCatalog, Depends(get_font_catalog)]


def get_typography_service(
    connection: Annotated[sqlite3.Connection, Depends(get_connection)],
    storage: Annotated[FileStorage, Depends(get_storage)],
    catalog: Annotated[FontCatalog, Depends(get_font_catalog)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TypographyService:
    return TypographyService(connection, storage, catalog, settings)


TypographyServiceDep = Annotated[TypographyService, Depends(get_typography_service)]
