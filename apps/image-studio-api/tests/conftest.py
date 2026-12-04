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


@pytest.fixture
def make_client(settings):
    """Build clients bound to a given OCR provider; all are closed at teardown."""
    clients: list[TestClient] = []

    def factory(provider=None) -> TestClient:
        test_client = TestClient(create_app(settings, ocr_provider=provider))
        test_client.__enter__()
        clients.append(test_client)
        return test_client

    yield factory
    for test_client in clients:
        test_client.__exit__(None, None, None)


def make_exif_jpeg(stored_size: tuple[int, int], orientation: int) -> bytes:
    image = Image.new("RGB", stored_size, (10, 120, 200))
    exif = Image.Exif()
    exif[0x0112] = orientation
    buffer = BytesIO()
    image.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


@pytest.fixture
def make_seg_client(settings):
    """Clients bound to a segmentation provider."""
    clients: list[TestClient] = []

    def factory(provider) -> TestClient:
        test_client = TestClient(create_app(settings, segmentation_provider=provider))
        test_client.__enter__()
        clients.append(test_client)
        return test_client

    yield factory
    for test_client in clients:
        test_client.__exit__(None, None, None)


@pytest.fixture
def make_recon_client(settings):
    """Clients bound to reconstruction providers (None = the real default registry)."""
    clients: list[TestClient] = []

    def factory(providers=None) -> TestClient:
        test_client = TestClient(create_app(settings, reconstruction_providers=providers))
        test_client.__enter__()
        clients.append(test_client)
        return test_client

    yield factory
    for test_client in clients:
        test_client.__exit__(None, None, None)
