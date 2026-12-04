import hashlib
import sqlite3
from io import BytesIO

import numpy as np
import pytest
from PIL import Image

from app.providers.segmentation.base import (
    ProviderCapabilities,
    ProviderFailedError,
    ProviderUnavailableError,
)

from .conftest import make_exif_jpeg, make_image, upload
from .fakes import FakeSegmentationProvider


def run_url(project_id, asset_id):
    return f"/api/v1/projects/{project_id}/assets/{asset_id}/segmentation-runs"


def start(client, project_id, asset_id, **body):
    return client.post(run_url(project_id, asset_id), json=body)


def png_bytes(array: np.ndarray, mode="L") -> bytes:
    buffer = BytesIO()
    Image.fromarray(array, mode).save(buffer, format="PNG")
    return buffer.getvalue()


def revise(client, project_id, mask_id, data, name="mask.png"):
    return client.post(
        f"/api/v1/projects/{project_id}/masks/{mask_id}/revisions",
        files={"file": (name, data, "image/png")},
    )


def mask_pixels(client, mask):
    return np.array(Image.open(BytesIO(client.get(mask["content_url"]).content)))


@pytest.fixture
def setup(make_seg_client):
    provider = FakeSegmentationProvider()
    client = make_seg_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "Seg"}).json()["id"]
    asset = upload(client, project_id, make_image("PNG", (80, 60))).json()
    return client, provider, project_id, asset


def finished_run(client, project_id, run):
    return client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}").json()


BOX = {"x": 10, "y": 5, "width": 30, "height": 20}


def test_provider_capabilities_are_exposed(setup):
    client, *_ = setup
    info = client.get("/api/v1/segmentation/provider").json()
    assert info["name"] == "fake-seg" and info["ready"] is True
    assert info["capabilities"] == {
        "supports_point_prompts": True,
        "supports_box_prompt": True,
        "supports_soft_mask": False,
        "requires_prompt": True,
        "max_points": 4,
    }


def test_run_produces_a_binary_mask_aligned_to_the_original_pixels(setup, settings):
    client, provider, project_id, asset = setup
    queued = start(client, project_id, asset["id"], box=BOX, points=[]).json()
    assert queued["status"] == "queued" and queued["prompts"]["box"] == BOX

    run = finished_run(client, project_id, queued)
    assert run["status"] == "succeeded" and run["mask_count"] == 1
    assert (run["image_width"], run["image_height"]) == (80, 60)
    assert run["model_id"] == "fake-seg-1" and run["provider_metadata"] == {"fake": 1}
    assert provider.calls[0][0] == (80, 60)

    (mask,) = client.get(
        f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks"
    ).json()
    assert (mask["width"], mask["height"]) == (80, 60)
    assert (mask["kind"], mask["origin"], mask["revision"]) == ("binary", "provider", 0)
    assert mask["parent_mask_id"] is None and mask["run_id"] == run["id"]
    assert mask["score"] == 1.0  # the provider said 1.7; scores are clamped to [0, 1]
    assert mask["selected_pixels"] == 30 * 20
    assert mask["provenance"]["operation"] == "segmentation"

    pixels = mask_pixels(client, mask)
    assert pixels.shape == (60, 80)  # rows = height, columns = width
    assert set(np.unique(pixels)) == {0, 255}
    assert (pixels[5:25, 10:40] == 255).all()  # box prompt == selected region, in pixels
    assert pixels[0, 0] == 0 and pixels[30, 60] == 0

    # The mask is a regular asset of kind "mask" derived from the source, stored as PNG.
    stored = client.get(f"/api/v1/projects/{project_id}/assets/{mask['id']}").json()
    assert stored["kind"] == "mask" and stored["parent_asset_id"] == asset["id"]
    assert stored["mime_type"] == "image/png"
    assert stored["sha256"] == hashlib.sha256(client.get(mask["content_url"]).content).hexdigest()
    assert (settings.data_dir / "projects" / project_id / "masks" / f"{mask['id']}.png").is_file()


def test_point_prompts_reach_the_provider_in_original_coordinates(setup):
    client, provider, project_id, asset = setup
    points = [{"x": 30.5, "y": 20, "foreground": True}, {"x": 1, "y": 2, "foreground": False}]
    run = finished_run(client, project_id, start(client, project_id, asset["id"], points=points).json())
    assert run["status"] == "succeeded"
    prompts = provider.calls[0][1]
    assert [(p.x, p.y, p.foreground) for p in prompts.points] == [(30.5, 20, True), (1, 2, False)]
    assert prompts.box is None
    assert run["prompts"]["points"] == points


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({}, "prompt_required"),
        ({"box": {"x": 70, "y": 0, "width": 30, "height": 10}}, "prompt_out_of_bounds"),
        ({"points": [{"x": 81, "y": 1, "foreground": True}]}, "prompt_out_of_bounds"),
        ({"box": {"x": 0, "y": 0, "width": -1, "height": 5}}, "invalid_prompt"),
        ({"points": [{"x": 1, "y": 1, "foreground": True}] * 5}, "too_many_points"),
    ],
)
def test_invalid_prompts_are_rejected_before_any_run_is_recorded(setup, body, code):
    client, provider, project_id, asset = setup
    response = start(client, project_id, asset["id"], **body)
    assert response.status_code == 422 and response.json()["error"]["code"] == code
    assert client.get(run_url(project_id, asset["id"])).json() == []
    assert provider.calls == []


def test_unsupported_prompt_types_are_rejected_not_simulated(make_seg_client):
    provider = FakeSegmentationProvider(
        capabilities=ProviderCapabilities(False, True, False, True, 0)
    )
    client = make_seg_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()
    response = start(client, project_id, asset["id"], points=[{"x": 1, "y": 1, "foreground": True}])
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "prompt_unsupported"


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ProviderUnavailableError("onnxruntime is not installed"), "segmentation_provider_unavailable"),
        (ProviderFailedError("boom /secret"), "segmentation_provider_failed"),
        (RuntimeError("secret detail"), "segmentation_unexpected_error"),
    ],
)
def test_provider_failures_are_recorded_without_leaking_internals(make_seg_client, error, code):
    client = make_seg_client(FakeSegmentationProvider(error=error))
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    assert run["status"] == "failed" and run["error_code"] == code
    assert "secret" not in run["error_message"] and run["mask_count"] == 0
    assert client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/masks").json() == []


@pytest.mark.parametrize(
    "bad",
    [
        np.zeros((60, 80), dtype=np.float32),
        np.zeros((80, 60), dtype=np.uint8),  # transposed
        np.full((60, 80), 9, dtype=np.uint8),  # not binary
        "mask",
    ],
)
def test_invalid_provider_masks_fail_the_run_and_store_nothing(make_seg_client, settings, bad):
    client = make_seg_client(FakeSegmentationProvider(mask=bad))
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image("PNG", (80, 60))).json()
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    assert run["status"] == "failed" and run["error_code"] == "segmentation_invalid_output"
    assert not (settings.data_dir / "projects" / project_id / "masks").exists()


def test_exif_orientation_defines_mask_dimensions(make_seg_client):
    provider = FakeSegmentationProvider()
    client = make_seg_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_exif_jpeg((40, 30), 6), "p.jpg", "image/jpeg").json()
    assert (asset["width"], asset["height"]) == (30, 40)
    run = finished_run(
        client, project_id, start(client, project_id, asset["id"], box={"x": 2, "y": 3, "width": 10, "height": 12}).json()
    )
    assert provider.calls[0][0] == (30, 40)
    (mask,) = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()
    assert (mask["width"], mask["height"]) == (30, 40)
    assert mask_pixels(client, mask).shape == (40, 30)


def test_previous_runs_and_masks_are_preserved(setup):
    client, _, project_id, asset = setup
    first = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    second = finished_run(
        client,
        project_id,
        start(client, project_id, asset["id"], points=[{"x": 40, "y": 30, "foreground": True}]).json(),
    )
    runs = client.get(run_url(project_id, asset["id"])).json()
    assert [r["id"] for r in runs] == [second["id"], first["id"]]
    masks = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/masks").json()
    assert len(masks) == 2 and {m["run_id"] for m in masks} == {first["id"], second["id"]}
    first_mask = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{first['id']}/masks").json()[0]
    assert first_mask["selected_pixels"] == 30 * 20  # unchanged by the later run


def test_original_image_is_never_modified(setup, settings):
    client, _, project_id, asset = setup
    original = next((settings.data_dir / "projects" / project_id / "originals").iterdir())
    before = (hashlib.sha256(original.read_bytes()).hexdigest(), original.stat().st_mtime_ns)
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    mask = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    revise(client, project_id, mask["id"], png_bytes(np.zeros((60, 80), np.uint8)))
    client.post(f"/api/v1/projects/{project_id}/masks/{mask['id']}/foreground")
    assert (hashlib.sha256(original.read_bytes()).hexdigest(), original.stat().st_mtime_ns) == before
    assert hashlib.sha256(client.get(asset["content_url"]).content).hexdigest() == asset["sha256"]
    assert not original.stat().st_mode & 0o222
    assert [p.name for p in original.parent.iterdir()] == [original.name]


def test_mask_revisions_keep_history_and_never_overwrite(setup):
    client, _, project_id, asset = setup
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    base = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    base_pixels = mask_pixels(client, base)

    edited = base_pixels.copy()
    edited[0:5, 0:5] = 255  # "add"
    edited[10:15, 15:20] = 0  # "subtract"
    response = revise(client, project_id, base["id"], png_bytes(edited))
    assert response.status_code == 201
    rev1 = response.json()
    assert rev1["revision"] == 1 and rev1["origin"] == "user_edit"
    assert rev1["parent_mask_id"] == base["id"] and rev1["run_id"] == run["id"]
    assert rev1["selected_pixels"] == int((edited == 255).sum())
    assert np.array_equal(mask_pixels(client, rev1), edited)

    rev2 = revise(client, project_id, rev1["id"], png_bytes(np.zeros((60, 80), np.uint8))).json()
    assert rev2["revision"] == 2 and rev2["parent_mask_id"] == rev1["id"]

    # Every earlier version is still there and unchanged.
    assert np.array_equal(mask_pixels(client, base), base_pixels)
    listed = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()
    assert [m["revision"] for m in listed] == [0, 1, 2]
    assert client.get(f"/api/v1/projects/{project_id}/masks/{rev1['id']}").json() == rev1
    # Revisions are chained through asset parents, so an edited-from mask cannot be deleted.
    blocked = client.delete(f"/api/v1/projects/{project_id}/assets/{base['id']}")
    assert blocked.status_code == 409


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (b"", "empty_file"),
        (b"junk", "mask_invalid"),
        (png_bytes(np.zeros((59, 80), np.uint8)), "mask_wrong_size"),
        (png_bytes(np.full((60, 80), 100, np.uint8)), "mask_not_binary"),
        (png_bytes(np.full((60, 80, 3), (255, 0, 0), np.uint8), "RGB"), "mask_not_gray"),
    ],
)
def test_invalid_revisions_are_rejected_and_store_nothing(setup, settings, data, code):
    client, _, project_id, asset = setup
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    base = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    response = revise(client, project_id, base["id"], data)
    assert response.status_code == 422 and response.json()["error"]["code"] == code
    assert len(client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/masks").json()) == 1
    assert len(list((settings.data_dir / "projects" / project_id / "masks").iterdir())) == 1


def test_revision_size_limit(make_seg_client, tmp_path):
    from fastapi.testclient import TestClient

    from app.core.config import Settings
    from app.main import create_app

    limited = Settings(data_dir=tmp_path, max_upload_bytes=300, _env_file=None)
    with TestClient(create_app(limited, segmentation_provider=FakeSegmentationProvider())) as client:
        project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
        asset = upload(client, project_id, make_image("PNG", (8, 6))).json()
        run = finished_run(client, project_id, start(client, project_id, asset["id"], box={"x": 0, "y": 0, "width": 4, "height": 3}).json())
        base = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
        noisy = np.random.default_rng(0).integers(0, 2, (200, 200), dtype=np.uint8) * 255
        # Mask is 8x6, so a large file fails the size check before the dimension check.
        response = revise(client, project_id, base["id"], png_bytes(noisy.astype(np.uint8)))
        assert response.status_code == 413


def test_transparent_foreground_preserves_size_rgb_and_uses_the_mask_as_alpha(setup, settings):
    client, _, project_id, asset = setup
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    mask = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]

    response = client.post(f"/api/v1/projects/{project_id}/masks/{mask['id']}/foreground")
    assert response.status_code == 201
    derived = response.json()
    assert derived["kind"] == "intermediate" and derived["parent_asset_id"] == asset["id"]
    assert (derived["width"], derived["height"]) == (80, 60)
    assert derived["original_filename"].endswith("-foreground.png")

    out = Image.open(BytesIO(client.get(derived["content_url"]).content))
    assert out.mode == "RGBA" and out.size == (80, 60)
    source = np.array(Image.open(BytesIO(client.get(asset["content_url"]).content)).convert("RGB"))
    pixels = np.array(out)
    assert np.array_equal(pixels[..., :3], source)  # source RGB kept, also under alpha 0
    assert np.array_equal(pixels[..., 3], mask_pixels(client, mask))  # alpha == mask

    # Same mask -> same asset (200), nothing duplicated; provenance is recorded.
    again = client.post(f"/api/v1/projects/{project_id}/masks/{mask['id']}/foreground")
    assert again.status_code == 200 and again.json()["id"] == derived["id"]
    connection = sqlite3.connect(settings.database_path)
    row = connection.execute(
        "SELECT operation, source_asset_id, mask_asset_id FROM derivations WHERE asset_id = ?",
        (derived["id"],),
    ).fetchone()
    connection.close()
    assert row == ("remove_background", asset["id"], mask["id"])

    # An edited mask gives a different, separate result.
    edited = revise(client, project_id, mask["id"], png_bytes(np.full((60, 80), 255, np.uint8))).json()
    second = client.post(f"/api/v1/projects/{project_id}/masks/{edited['id']}/foreground").json()
    assert second["id"] != derived["id"]
    assert np.array(Image.open(BytesIO(client.get(second["content_url"]).content)))[..., 3].min() == 255


def test_unknown_resources_return_404(setup):
    client, _, project_id, asset = setup
    base = f"/api/v1/projects/{project_id}"
    assert start(client, project_id, "0" * 32, box=BOX).status_code == 404
    for url in (
        f"{base}/segmentation-runs/nope",
        f"{base}/segmentation-runs/nope/masks",
        f"{base}/masks/nope",
        f"{base}/assets/{'0' * 32}/masks",
    ):
        assert client.get(url).status_code == 404
    assert client.post(f"{base}/masks/nope/foreground").status_code == 404
    assert revise(client, project_id, "nope", b"x").status_code == 404
    other = client.post("/api/v1/projects", json={"name": "B"}).json()["id"]
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    assert client.get(f"/api/v1/projects/{other}/segmentation-runs/{run['id']}").status_code == 404


def test_a_mask_cannot_be_segmented(setup):
    client, _, project_id, asset = setup
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    mask = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    response = start(client, project_id, mask["id"], box=BOX)
    assert response.status_code == 422 and response.json()["error"]["code"] == "invalid_source_asset"


def test_everything_survives_a_restart_and_unfinished_runs_are_failed(make_seg_client, settings):
    first = make_seg_client(FakeSegmentationProvider())
    project_id = first.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(first, project_id, make_image("PNG", (80, 60))).json()
    run = finished_run(first, project_id, start(first, project_id, asset["id"], box=BOX).json())
    mask = first.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    connection = sqlite3.connect(settings.database_path)
    connection.execute(
        "INSERT INTO segmentation_runs (id, project_id, source_asset_id, provider, prompts_json,"
        " config_json, status, created_at) VALUES (?, ?, ?, 'fake-seg', '{\"points\": [], \"box\": null}',"
        " '{}', 'running', '2026-01-01T00:00:00.000Z')",
        ("e" * 32, project_id, asset["id"]),
    )
    connection.commit()
    connection.close()

    second = make_seg_client(FakeSegmentationProvider())
    assert second.get(f"/api/v1/projects/{project_id}/masks/{mask['id']}").json() == mask
    assert np.array_equal(mask_pixels(second, mask), mask_pixels(first, mask))
    interrupted = second.get(f"/api/v1/projects/{project_id}/segmentation-runs/{'e' * 32}").json()
    assert interrupted["status"] == "failed" and interrupted["error_code"] == "interrupted"


def test_deleting_a_project_removes_masks_and_files(setup, settings):
    client, _, project_id, asset = setup
    run = finished_run(client, project_id, start(client, project_id, asset["id"], box=BOX).json())
    mask = client.get(f"/api/v1/projects/{project_id}/segmentation-runs/{run['id']}/masks").json()[0]
    client.post(f"/api/v1/projects/{project_id}/masks/{mask['id']}/foreground")
    client.delete(f"/api/v1/projects/{project_id}")
    assert not (settings.data_dir / "projects" / project_id).exists()
    connection = sqlite3.connect(settings.database_path)
    counts = connection.execute(
        "SELECT (SELECT COUNT(*) FROM masks), (SELECT COUNT(*) FROM segmentation_runs),"
        " (SELECT COUNT(*) FROM derivations), (SELECT COUNT(*) FROM assets)"
    ).fetchone()
    connection.close()
    assert counts == (0, 0, 0, 0)
