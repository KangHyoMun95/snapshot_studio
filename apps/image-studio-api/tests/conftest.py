from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.main import create_app


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(data_dir=tmp_path / "data", _env_file=None)


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as test_client:
        yield test_client


def make_image(image_format: str = "PNG", size: tuple[int, int] = (40, 30)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, (200, 40, 40)).save(buffer, format=image_format)
    return buffer.getvalue()


@pytest.fixture
def project_id(client) -> str:
    response = client.post("/api/v1/projects", json={"name": "Demo"})
    assert response.status_code == 201
    return response.json()["id"]


def upload(client, project_id: str, data: bytes, filename: str = "photo.png", mime: str = "image/png"):
    return client.post(
        f"/api/v1/projects/{project_id}/assets", files={"file": (filename, data, mime)}
    )
