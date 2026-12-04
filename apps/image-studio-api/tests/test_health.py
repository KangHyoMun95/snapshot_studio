import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.main import create_app


def test_health(tmp_path):
    settings = Settings(
        cors_origins=["http://127.0.0.1:5173"], data_dir=tmp_path, _env_file=None
    )
    with TestClient(create_app(settings)) as client:
        response = client.get(
            "/api/v1/health", headers={"Origin": "http://127.0.0.1:5173"}
        )

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "image-studio-api"}
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5173"


def test_cors_defaults_by_environment(monkeypatch, tmp_path):
    monkeypatch.delenv("IMAGE_STUDIO_CORS_ORIGINS", raising=False)
    development = Settings(environment="development", _env_file=None)
    assert "http://localhost:5173" in development.allowed_origins

    monkeypatch.setenv("IMAGE_STUDIO_ENVIRONMENT", "production")
    production = Settings(data_dir=tmp_path, _env_file=None)
    with TestClient(create_app(production)) as client:
        response = client.get(
            "/api/v1/health", headers={"Origin": "http://localhost:5173"}
        )

    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("origin", ["*", "https://*.example.com", "https://example.com/path"])
def test_rejects_invalid_origins(origin):
    with pytest.raises(ValidationError, match="CORS origins"):
        Settings(cors_origins=[origin], _env_file=None)
