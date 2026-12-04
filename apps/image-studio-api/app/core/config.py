from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOCAL_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="IMAGE_STUDIO_",
        env_file=".env",
    )

    environment: Literal["development", "production"] = "development"
    cors_origins: list[str] | None = None
    # Relative paths resolve against the working directory of the API process.
    data_dir: Path = Path("data/image-studio")
    max_upload_bytes: int = Field(default=25 * 1024 * 1024, gt=0)
    max_image_pixels: int = Field(default=64_000_000, gt=0)
    max_image_side: int = Field(default=16_384, gt=0)
    # Model weights downloaded on first use (see docs/decisions/0004). Relative paths
    # resolve against the working directory; defaults to <data_dir>/models.
    models_dir: Path | None = None
    # Fonts for typography analysis (docs/decisions/0007). Fonts are never downloaded: they
    # come from the system font directories, these extra directories and fonts the user
    # uploads into <data_dir>/fonts.
    font_dirs: list[Path] = Field(default_factory=list)
    include_system_fonts: bool = True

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

    @property
    def user_fonts_dir(self) -> Path:
        return self.data_dir / "fonts"

    @property
    def database_path(self) -> Path:
        return self.data_dir / "image-studio.sqlite3"

    @property
    def resolved_models_dir(self) -> Path:
        return self.models_dir if self.models_dir is not None else self.data_dir / "models"
