import hashlib
import sqlite3

import pytest
from PIL import Image

from app.core.config import Settings
from app.processing.image_inspection import ImageRejectedError, inspect_image
from app.services.asset_service import sanitize_filename
from app.storage.filesystem import FileStorage, UnsafePathError

from .conftest import make_image, upload


@pytest.mark.parametrize(
    ("image_format", "mime", "extension"),
    [("PNG", "image/png", "png"), ("JPEG", "image/jpeg", "jpg"), ("WEBP", "image/webp", "webp")],
)
def test_upload_persists_metadata_and_bytes(client, settings, project_id, image_format, mime, extension):
    data = make_image(image_format, (64, 48))
    response = upload(client, project_id, data, "../../etc/pic.bin", "application/octet-stream")

    assert response.status_code == 201
    asset = response.json()
    assert asset["kind"] == "original"
    assert asset["original_filename"] == "pic.bin"  # client path discarded
    assert asset["mime_type"] == mime  # derived from content, not from the client
    assert asset["image_format"] == image_format
    assert (asset["width"], asset["height"]) == (64, 48)
    assert asset["file_size"] == len(data)
    assert asset["sha256"] == hashlib.sha256(data).hexdigest()
    assert asset["parent_asset_id"] is None
    assert "storage_path" not in asset

    content = client.get(asset["content_url"])
    assert content.status_code == 200
    assert content.content == data  # original bytes preserved exactly
    assert content.headers["content-type"] == mime
    assert content.headers["x-content-type-options"] == "nosniff"

    stored = settings.data_dir / "projects" / project_id / "originals" / f"{asset['id']}.{extension}"
    assert stored.read_bytes() == data
    assert not stored.stat().st_mode & 0o222  # read-only on disk

    assert client.get(f"/api/v1/projects/{project_id}/assets").json() == [asset]
    assert client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}").json() == asset


def test_upload_creates_directories_lazily(client, settings, project_id):
    assert not (settings.data_dir / "projects").exists()
    upload(client, project_id, make_image())
    assert sorted(p.name for p in (settings.data_dir / "projects" / project_id).iterdir()) == ["originals"]


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (b"", "empty_file"),
        (b"not an image at all", "invalid_image"),
        (make_image("PNG")[:60], "invalid_image"),  # truncated
        (make_image("GIF"), "unsupported_format"),
    ],
)
def test_invalid_uploads_are_rejected_without_side_effects(client, settings, project_id, data, code):
    response = upload(client, project_id, data, "photo.png", "image/png")  # client claims PNG
    assert response.status_code == 422
    assert response.json()["error"]["code"] == code
    assert client.get(f"/api/v1/projects/{project_id}/assets").json() == []
    assert not (settings.data_dir / "projects").exists()


def test_upload_to_unknown_project_is_404(client):
    response = upload(client, "0" * 32, make_image())
    assert response.status_code == 404


def test_upload_size_limit(tmp_path):
    from fastapi.testclient import TestClient

    from app.main import create_app

    limited = Settings(data_dir=tmp_path, max_upload_bytes=300, _env_file=None)
    with TestClient(create_app(limited)) as client:
        pid = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
        big = make_image("PNG", (200, 200))
        assert len(big) > 300
        response = upload(client, pid, big)
        assert response.status_code == 413
        assert response.json()["error"]["code"] == "file_too_large"
        # Declared body size far above the limit is refused before parsing.
        huge = client.post(
            f"/api/v1/projects/{pid}/assets", content=b"x", headers={"content-length": str(10**9)}
        )
        assert huge.status_code == 413
        assert huge.json()["error"]["code"] == "payload_too_large"


def test_image_dimension_limits(tmp_path):
    assert inspect_image(make_image("PNG", (10, 10)), 100, 10).width == 10
    with pytest.raises(ImageRejectedError) as side:
        inspect_image(make_image("PNG", (11, 1)), 1_000_000, 10)
    assert side.value.code == "image_too_large"
    with pytest.raises(ImageRejectedError) as pixels:
        inspect_image(make_image("PNG", (10, 11)), 100, 1000)
    assert pixels.value.code == "image_too_large"


def test_decompression_bomb_is_rejected_before_decoding():
    # A tiny PNG declaring a 30000x30000 canvas.
    from io import BytesIO

    buffer = BytesIO()
    Image.new("1", (30000, 30000)).save(buffer, format="PNG", optimize=True)
    with pytest.raises(ImageRejectedError) as error:
        inspect_image(buffer.getvalue(), 64_000_000, 16_384)
    assert error.value.code == "image_too_large"


def test_sanitize_filename():
    assert sanitize_filename("a/b\\c.png", "x.png") == "c.png"
    assert sanitize_filename("..", "x.png") == "x.png"
    assert sanitize_filename("bad\x00na\x07me.png", "x.png") == "badname.png"
    assert sanitize_filename(None, "x.png") == "x.png"
    assert len(sanitize_filename("a" * 400 + ".png", "x.png")) == 255


@pytest.mark.parametrize("path", ["../outside", "/etc/passwd", "projects/../../x", "a/../../b", ""])
def test_storage_rejects_path_traversal(tmp_path, path):
    storage = FileStorage(tmp_path / "root")
    with pytest.raises(UnsafePathError):
        storage.resolve(path)
    with pytest.raises(UnsafePathError):
        storage.write_new(path, b"x")


def test_storage_rejects_unsafe_identifiers_and_symlink_escape(tmp_path):
    from app.domain.models import AssetKind

    root = tmp_path / "root"
    storage = FileStorage(root)
    with pytest.raises(UnsafePathError):
        storage.asset_path("../..", AssetKind.ORIGINAL, "a" * 32, "png")
    with pytest.raises(UnsafePathError):
        storage.asset_path("a" * 32, AssetKind.ORIGINAL, "a" * 32, "../png")
    outside = tmp_path / "outside"
    outside.mkdir()
    root.mkdir()
    (root / "link").symlink_to(outside)
    with pytest.raises(UnsafePathError):
        storage.write_new("link/file.png", b"x")
    assert not (outside / "file.png").exists()


def test_write_new_never_overwrites(tmp_path):
    storage = FileStorage(tmp_path)
    storage.write_new("projects/a/file.png", b"first")
    with pytest.raises(FileExistsError):
        storage.write_new("projects/a/file.png", b"second")
    assert (tmp_path / "projects/a/file.png").read_bytes() == b"first"
    assert [p.name for p in (tmp_path / "projects/a").iterdir()] == ["file.png"]  # no temp left


def test_delete_asset_removes_row_and_file(client, settings, project_id):
    asset = upload(client, project_id, make_image()).json()
    stored = next((settings.data_dir / "projects" / project_id).rglob("*.png"))
    assert client.delete(f"/api/v1/projects/{project_id}/assets/{asset['id']}").status_code == 204
    assert not stored.exists()
    assert client.get(asset["content_url"]).status_code == 404
    assert client.delete(f"/api/v1/projects/{project_id}/assets/{asset['id']}").status_code == 404


def test_asset_is_scoped_to_its_project(client, project_id):
    asset = upload(client, project_id, make_image()).json()
    other = client.post("/api/v1/projects", json={"name": "Other"}).json()["id"]
    assert client.get(f"/api/v1/projects/{other}/assets/{asset['id']}").status_code == 404
    assert client.delete(f"/api/v1/projects/{other}/assets/{asset['id']}").status_code == 404
    assert client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}").status_code == 200


def test_delete_project_removes_assets_and_only_its_files(client, settings, project_id):
    other = client.post("/api/v1/projects", json={"name": "Other"}).json()["id"]
    upload(client, project_id, make_image())
    keep = upload(client, other, make_image()).json()

    assert client.delete(f"/api/v1/projects/{project_id}").status_code == 204

    assert not (settings.data_dir / "projects" / project_id).exists()
    assert client.get(keep["content_url"]).status_code == 200
    connection = sqlite3.connect(settings.database_path)
    assert connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    connection.close()


def test_asset_with_derived_assets_cannot_be_deleted(client, settings, project_id):
    parent = upload(client, project_id, make_image()).json()
    connection = sqlite3.connect(settings.database_path)
    connection.execute(
        "INSERT INTO assets VALUES ('" + "b" * 32 + "', ?, 'mask', 'm.png', 'projects/m.png',"
        " 'image/png', 'PNG', 1, 1, 1, 'x', '2026-01-01T00:00:00.000Z', ?)",
        (project_id, parent["id"]),
    )
    connection.commit()
    connection.close()

    response = client.delete(f"/api/v1/projects/{project_id}/assets/{parent['id']}")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "asset_has_derived_assets"
    assert client.get(parent["content_url"]).status_code == 200


def test_failed_insert_leaves_no_file(client, settings, project_id, monkeypatch):
    from app.repositories import asset_repository

    def boom(self, asset):
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(asset_repository.AssetRepository, "insert", boom)
    safe_client = type(client)(client.app, raise_server_exceptions=False)
    response = upload(safe_client, project_id, make_image())
    assert response.status_code == 500
    assert "disk" not in response.text  # internals are not exposed
    assert list((settings.data_dir / "projects").rglob("*.png")) == []
    assert list((settings.data_dir / "projects").rglob("*.tmp")) == []


def test_files_and_rows_stay_consistent(client, settings, project_id):
    for _ in range(3):
        upload(client, project_id, make_image())
    connection = sqlite3.connect(settings.database_path)
    paths = {row[0] for row in connection.execute("SELECT storage_path FROM assets")}
    connection.close()
    on_disk = {
        p.relative_to(settings.data_dir).as_posix()
        for p in (settings.data_dir / "projects").rglob("*")
        if p.is_file()
    }
    assert paths == on_disk and len(paths) == 3
