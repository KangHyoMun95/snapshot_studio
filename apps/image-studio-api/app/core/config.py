from typing import Literal
from urllib.parse import urlsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOCAL_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="IMAGE_STUDIO_",
        env_file=".env",
    )

    environment: Literal["development", "production"] = "development"
    cors_origins: list[str] | None = None

    @field_validator("cors_origins")
    @classmethod
    def validate_origins(cls, origins: list[str] | None) -> list[str] | None:
        for origin in origins or []:
            parts = urlsplit(origin)
            port = parts.port
            if (
                parts.scheme not in {"http", "https"}
                or not parts.hostname
                or parts.username is not None
                or not parts.netloc
                or port == 0
                or origin != f"{parts.scheme}://{parts.netloc}"
                or any(char.isspace() or char in "*\\" for char in origin)
            ):
                raise ValueError("CORS origins must be exact HTTP or HTTPS origins")
        return origins

    @property
    def allowed_origins(self) -> list[str]:
        if self.cors_origins is not None:
            return self.cors_origins
        return LOCAL_ORIGINS.copy() if self.environment == "development" else []
