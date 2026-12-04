from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .api import assets, health, ocr, projects, reconstruction, segmentation, text_masks, typography
from .core.config import Settings
from .core.errors import AppError
from .providers.ocr.base import OcrProvider
from .providers.ocr.holder import OcrProviderHolder, holder_for
from .providers.ocr.paddle import create_paddle_provider
from .providers.reconstruction import lama, opencv_inpaint
from .providers.reconstruction.base import ReconstructionProvider
from .providers.reconstruction.registry import (
    ProviderStatus as ReconstructionStatus,
    ReconstructionProviderHolder,
    ReconstructionRegistry,
    holder_for_provider as reconstruction_holder_for,
)
from .providers.segmentation import mobile_sam
from .providers.segmentation.base import SegmentationProvider
from .providers.segmentation.holder import SegmentationProviderHolder, holder_for_provider
from .services.ocr_service import recover_interrupted_runs
from .services.font_catalog import FontCatalog
from .services.reconstruction_service import recover_interrupted_reconstruction_runs
from .services.typography_service import recover_interrupted_typography_analyses
from .services.segmentation_service import recover_interrupted_segmentation_runs
from .storage.database import initialize_database

# Multipart framing adds a little to the file itself.
_MULTIPART_OVERHEAD_BYTES = 1024 * 1024


def error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code, content={"error": {"code": code, "message": message}}
    )


class RejectOversizedBody:
    """Refuse requests whose declared body size is far above the upload limit."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self._app = app
        self._limit = max_bytes + _MULTIPART_OVERHEAD_BYTES

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            for name, value in scope["headers"]:
                if name == b"content-length" and value.isdigit() and int(value) > self._limit:
                    response = error_response(
                        413, "payload_too_large", "The request body is too large"
                    )
                    await response(scope, receive, send)
                    return
        await self._app(scope, receive, send)


def create_app(
    settings: Settings | None = None,
    ocr_provider: OcrProvider | None = None,
    segmentation_provider: SegmentationProvider | None = None,
    reconstruction_providers: list[ReconstructionProvider] | None = None,
    font_catalog: FontCatalog | None = None,
) -> FastAPI:
    """Build the app. The provider arguments replace the configured engines (used by tests)."""
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        initialize_database(settings.database_path)
        recover_interrupted_runs(settings)
        recover_interrupted_segmentation_runs(settings)
        recover_interrupted_reconstruction_runs(settings)
        recover_interrupted_typography_analyses(settings)
        yield

    app = FastAPI(title="Image Studio API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.font_catalog = font_catalog or FontCatalog(settings)
    app.state.ocr_holder = (
        holder_for(ocr_provider)
        if ocr_provider is not None
        else OcrProviderHolder("paddleocr", create_paddle_provider)
    )

    models_dir = settings.resolved_models_dir
    app.state.segmentation_holder = (
        holder_for_provider(segmentation_provider)
        if segmentation_provider is not None
        else SegmentationProviderHolder(
            mobile_sam.NAME,
            mobile_sam.CAPABILITIES,
            lambda: mobile_sam.create_provider(models_dir),
            lambda: mobile_sam.provider_status(models_dir),
            mobile_sam.MODEL_ID,
        )
    )

    def lama_status() -> ReconstructionStatus:
        installed, ready, detail = lama.provider_status(models_dir)
        return ReconstructionStatus(installed=installed, ready=ready, detail=detail)

    app.state.reconstruction_registry = ReconstructionRegistry(
        [reconstruction_holder_for(p) for p in reconstruction_providers]
        if reconstruction_providers is not None
        else [
            reconstruction_holder_for(opencv_inpaint.create_provider()),
            ReconstructionProviderHolder(
                lama.NAME,
                lama.METHODS,
                lambda: lama.create_provider(models_dir),
                lama_status,
                lama.MODEL_ID,
            ),
        ]
    )

    @app.exception_handler(AppError)
    async def handle_app_error(_: Request, error: AppError) -> JSONResponse:
        return error_response(error.status_code, error.code, error.message)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_: Request, error: RequestValidationError) -> JSONResponse:
        fields = ", ".join(
            ".".join(str(part) for part in item["loc"][1:]) or "body" for item in error.errors()
        )
        return error_response(422, "invalid_input", f"Invalid request: {fields}")

    app.add_middleware(RejectOversizedBody, max_bytes=settings.max_upload_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )
    app.include_router(health.router)
    app.include_router(projects.router, prefix="/api/v1")
    app.include_router(assets.router, prefix="/api/v1")
    app.include_router(ocr.router, prefix="/api/v1")
    app.include_router(segmentation.router, prefix="/api/v1")
    app.include_router(text_masks.router, prefix="/api/v1")
    app.include_router(reconstruction.router, prefix="/api/v1")
    app.include_router(typography.router, prefix="/api/v1")
    return app
