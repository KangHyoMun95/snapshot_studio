from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api.health import router
from .core.config import Settings


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="Image Studio API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["GET"],
    )
    app.include_router(router)
    return app
