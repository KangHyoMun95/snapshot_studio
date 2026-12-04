"""Stores a mask (or any derived image) as a new asset plus its metadata, consistently."""

import hashlib
import sqlite3
from collections.abc import Callable
from typing import Any

import numpy as np

from app.domain.models import Asset, AssetKind
from app.domain.segmentation import Derivation, Mask, MaskKind, MaskOrigin
from app.processing.masks import count_selected, encode_mask_png
from app.repositories.asset_repository import AssetRepository
from app.repositories.segmentation_repository import SegmentationRepository
from app.services.clock import new_id, utc_now
from app.storage.database import transaction
from app.storage.filesystem import FileStorage


def _png_asset(
    *,
    asset_id: str,
    project_id: str,
    kind: AssetKind,
    filename: str,
    path: str,
    data: bytes,
    width: int,
    height: int,
    parent_asset_id: str,
    created_at: str,
) -> Asset:
    return Asset(
        id=asset_id,
        project_id=project_id,
        kind=kind,
        original_filename=filename,
        storage_path=path,
        mime_type="image/png",
        image_format="PNG",
        width=width,
        height=height,
        file_size=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        created_at=created_at,
        parent_asset_id=parent_asset_id,
    )


class DerivedAssetStore:
    """File first, database second; the file is removed again if the insert fails, so
    every committed row has its file (same rule as original uploads)."""

    def __init__(self, connection: sqlite3.Connection, storage: FileStorage) -> None:
        self._connection = connection
        self._storage = storage
        self._assets = AssetRepository(connection)
        self._segmentation = SegmentationRepository(connection)

    def store_mask(
        self,
        *,
        project_id: str,
        source_asset_id: str,
        parent_asset_id: str,
        run_id: str | None,
        parent_mask_id: str | None,
        mask: np.ndarray,
        origin: MaskOrigin,
        revision: int,
        score: float | None,
        provenance: dict[str, Any],
        kind: MaskKind = MaskKind.BINARY,
        asset_id: str | None = None,
        in_transaction: Callable[[], None] | None = None,
    ) -> Mask:
        """Store a mask asset and its row. ``in_transaction`` runs after the mask row is
        inserted, in the same transaction, so related rows commit or roll back together."""
        height, width = mask.shape
        data = encode_mask_png(mask)
        asset_id = asset_id or new_id()
        created_at = utc_now()
        path = self._storage.asset_path(project_id, AssetKind.MASK, asset_id, "png")
        asset = _png_asset(
            asset_id=asset_id,
            project_id=project_id,
            kind=AssetKind.MASK,
            filename=f"mask-r{revision}.png",
            path=path,
            data=data,
            width=width,
            height=height,
            parent_asset_id=parent_asset_id,
            created_at=created_at,
        )
        record = Mask(
            asset_id=asset_id,
            project_id=project_id,
            source_asset_id=source_asset_id,
            run_id=run_id,
            parent_mask_id=parent_mask_id,
            kind=kind,
            origin=origin,
            width=width,
            height=height,
            selected_pixels=count_selected(mask) if kind == MaskKind.BINARY else int((mask > 0).sum()),
            score=score,
            created_at=created_at,
            revision=revision,
            provenance=provenance,
        )
        self._storage.write_new(path, data)
        try:
            with transaction(self._connection):
                self._assets.insert(asset)
                self._segmentation.insert_mask(record)
                if in_transaction is not None:
                    in_transaction()
        except BaseException:
            self._storage.delete_file(path)
            raise
        return record

    def store_derived_image(
        self,
        *,
        project_id: str,
        source_asset_id: str,
        mask_asset_id: str,
        operation: str,
        parameters: dict[str, Any],
        png_data: bytes,
        width: int,
        height: int,
        filename: str,
        kind: AssetKind = AssetKind.INTERMEDIATE,
        in_transaction: Callable[[str], None] | None = None,
    ) -> Asset:
        """Store a derived PNG asset and its derivation row. ``in_transaction`` receives the
        new asset id and runs in the same transaction (e.g. to point a run at its output)."""
        asset_id = new_id()
        created_at = utc_now()
        path = self._storage.asset_path(project_id, kind, asset_id, "png")
        asset = _png_asset(
            asset_id=asset_id,
            project_id=project_id,
            kind=kind,
            filename=filename,
            path=path,
            data=png_data,
            width=width,
            height=height,
            parent_asset_id=source_asset_id,
            created_at=created_at,
        )
        derivation = Derivation(
            asset_id=asset_id,
            operation=operation,
            source_asset_id=source_asset_id,
            mask_asset_id=mask_asset_id,
            parameters=parameters,
            created_at=created_at,
        )
        self._storage.write_new(path, png_data)
        try:
            with transaction(self._connection):
                self._assets.insert(asset)
                self._segmentation.insert_derivation(derivation)
                if in_transaction is not None:
                    in_transaction(asset_id)
        except BaseException:
            self._storage.delete_file(path)
            raise
        return asset
