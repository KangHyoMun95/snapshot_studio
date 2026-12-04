import hashlib
import sqlite3

import pytest

from app.providers.ocr.base import ProviderFailedError, ProviderUnavailableError

from .conftest import make_exif_jpeg, make_image, upload
from .fakes import FakeOcrProvider, detection, rect


def start(client, project_id, asset_id, **body):
    return client.post(f"/api/v1/projects/{project_id}/assets/{asset_id}/ocr-runs", json=body)


def regions(client, project_id, run_id):
    return client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}/regions").json()


@pytest.fixture
def setup(make_client):
    """A project with a 800x400 PNG and a client whose OCR provider returns two lines."""
    provider = FakeOcrProvider(
        [
            detection("Xin chào", rect(10, 10, 100, 20), rec=0.97, det=0.91),
            detection("Dòng hai", rect(10, 60, 80, 20)),
        ]
    )
    client = make_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "OCR"}).json()["id"]
    asset = upload(client, project_id, make_image("PNG", (800, 400))).json()
    return client, provider, project_id, asset


def test_run_is_processed_and_regions_are_returned_in_original_coordinates(setup):
    client, provider, project_id, asset = setup

    response = start(client, project_id, asset["id"], language="vi", max_inference_side=320)
    assert response.status_code == 202
    queued = response.json()
    assert queued["status"] == "queued" and queued["provider"] == "fake"

    run = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{queued['id']}").json()
    assert run["status"] == "succeeded"
    assert run["model_id"] == "fake-model-1"
    assert run["config"] == {"language": "vi", "max_inference_side": 320}
    assert (run["image_width"], run["image_height"]) == (800, 400)
    assert run["region_count"] == 2 and run["duration_ms"] >= 0
    assert run["provider_metadata"] == {"fake": True} and run["warnings"] == []

    # The provider saw the downscaled 320x160 copy ...
    assert provider.received_sizes == [(320, 160)]
    # ... and the stored geometry was mapped back by the 2.5 scale.
    first, second = regions(client, project_id, run["id"])
    assert first["raw_text"] == "Xin chào" and first["reading_order"] == 0
    assert first["raw_polygon"] == [[25, 25], [275, 25], [275, 75], [25, 75]]
    assert first["raw_bbox"] == {"x": 25, "y": 25, "width": 250, "height": 50}
    assert first["detection_confidence"] == 0.91 and first["recognition_confidence"] == 0.97
    assert first["rotation_degrees"] == 0 and first["language"] == "vi"
    assert second["raw_text"] == "Dòng hai" and second["detection_confidence"] == 0.8
    assert first["corrected_text"] is None and first["corrected_polygon"] is None

    one = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run['id']}/regions/{first['id']}")
    assert one.json() == first


def test_small_images_are_not_resized(setup):
    client, provider, project_id, asset = setup
    start(client, project_id, asset["id"])
    assert provider.received_sizes == [(800, 400)]
    assert provider.received_configs[0].language == "vi"


def test_previous_runs_are_preserved_and_listed_newest_first(setup):
    client, provider, project_id, asset = setup
    first = start(client, project_id, asset["id"]).json()
    provider.detections = [detection("Chỉ một", rect(5, 5, 40, 10))]
    second = start(client, project_id, asset["id"], language="en").json()

    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/ocr-runs").json()
    assert [run["id"] for run in listed] == [second["id"], first["id"]]
    assert [run["region_count"] for run in listed] == [1, 2]
    assert len(regions(client, project_id, first["id"])) == 2  # untouched by the second run
    assert [r["raw_text"] for r in regions(client, project_id, second["id"])] == ["Chỉ một"]


def test_original_image_is_not_modified_by_ocr(setup, settings):
    client, _, project_id, asset = setup
    stored = next((settings.data_dir / "projects" / project_id / "originals").iterdir())
    before = (hashlib.sha256(stored.read_bytes()).hexdigest(), stored.stat().st_mtime_ns)
    start(client, project_id, asset["id"])
    assert (hashlib.sha256(stored.read_bytes()).hexdigest(), stored.stat().st_mtime_ns) == before
    assert hashlib.sha256(client.get(asset["content_url"]).content).hexdigest() == asset["sha256"]
    assert [p.name for p in stored.parent.iterdir()] == [stored.name]


@pytest.mark.parametrize(
    ("error", "code", "message_part"),
    [
        (ProviderUnavailableError("PaddleOCR is not installed"), "ocr_provider_unavailable", "not installed"),
        (ProviderFailedError("boom /secret/path"), "ocr_provider_failed", "failed to process"),
        (RuntimeError("secret detail"), "ocr_unexpected_error", "unexpectedly"),
    ],
)
def test_provider_failures_are_recorded_without_leaking_internals(
    make_client, error, code, message_part
):
    client = make_client(FakeOcrProvider(error=error))
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()

    run = client.get(
        f"/api/v1/projects/{project_id}/ocr-runs/{start(client, project_id, asset['id']).json()['id']}"
    ).json()
    assert run["status"] == "failed" and run["error_code"] == code
    assert message_part in run["error_message"]
    assert "secret" not in run["error_message"]
    assert run["region_count"] == 0 and run["finished_at"] is not None


def test_invalid_provider_output_fails_the_run(make_client):
    client = make_client(FakeOcrProvider(output="not a list"))
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()
    run_id = start(client, project_id, asset["id"]).json()["id"]
    run = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}").json()
    assert run["status"] == "failed" and run["error_code"] == "ocr_invalid_output"


def test_malformed_detections_are_dropped_and_reported_as_warnings(make_client):
    provider = FakeOcrProvider(
        [detection("ok", rect(10, 10, 40, 10)), detection("", rect(10, 40, 40, 10))]
    )
    client = make_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()
    run_id = start(client, project_id, asset["id"]).json()["id"]
    run = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}").json()
    assert run["status"] == "succeeded" and run["region_count"] == 1
    assert len(run["warnings"]) == 1


def test_missing_ocr_engine_is_reported_when_nothing_is_injected(client, project_id, monkeypatch):
    import builtins

    real_import = builtins.__import__

    def blocked(name, *args, **kwargs):
        if name.split(".")[0] == "paddleocr":
            raise ImportError("blocked for the test")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", blocked)
    asset = upload(client, project_id, make_image()).json()
    run_id = start(client, project_id, asset["id"]).json()["id"]
    run = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}").json()
    assert run["status"] == "failed" and run["error_code"] == "ocr_provider_unavailable"
    assert "pip install" in run["error_message"]


def test_exif_orientation_defines_image_dimensions_and_ocr_input(make_client):
    provider = FakeOcrProvider([detection("rotated", rect(2, 2, 20, 8))])
    client = make_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    data = make_exif_jpeg((40, 30), orientation=6)  # displayed as 30x40
    asset = upload(client, project_id, data, "photo.jpg", "image/jpeg").json()
    assert (asset["width"], asset["height"]) == (30, 40)
    assert client.get(asset["content_url"]).content == data  # bytes untouched

    run_id = start(client, project_id, asset["id"]).json()["id"]
    run = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}").json()
    assert (run["image_width"], run["image_height"]) == (30, 40)
    assert provider.received_sizes == [(30, 40)]


def test_unknown_resources_and_invalid_options(setup):
    client, _, project_id, asset = setup
    assert start(client, project_id, "0" * 32).status_code == 404
    assert start(client, "unknown", asset["id"]).status_code == 404
    assert client.get(f"/api/v1/projects/{project_id}/ocr-runs/nope").json()["error"]["code"] == "ocr_run_not_found"
    run_id = start(client, project_id, asset["id"]).json()["id"]
    missing = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}/regions/nope")
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "text_region_not_found"
    other = client.post("/api/v1/projects", json={"name": "B"}).json()["id"]
    assert client.get(f"/api/v1/projects/{other}/ocr-runs/{run_id}").status_code == 404

    for body in ({"language": "fr"}, {"max_inference_side": 10}, {"extra": 1}):
        assert start(client, project_id, asset["id"], **body).status_code == 422


def test_corrections_are_stored_separately_from_raw_results(setup):
    client, _, project_id, asset = setup
    run_id = start(client, project_id, asset["id"]).json()["id"]
    region = regions(client, project_id, run_id)[0]
    url = f"/api/v1/projects/{project_id}/ocr-runs/{run_id}/regions/{region['id']}"

    patched = client.patch(
        url, json={"text": "  Xin chào bạn  ", "polygon": [[12, 12], [112, 12], [112, 40.5], [12, 40.5]]}
    ).json()
    assert patched["corrected_text"] == "Xin chào bạn"
    assert patched["corrected_polygon"] == [[12, 12], [112, 12], [112, 40.5], [12, 40.5]]
    assert patched["corrected_bbox"] == {"x": 12, "y": 12, "width": 100, "height": 29}
    assert patched["corrected_at"]
    for key in ("raw_text", "raw_polygon", "raw_bbox", "detection_confidence"):
        assert patched[key] == region[key]  # raw OCR output is preserved

    # Omitted fields keep their correction; null restores the raw value for that field.
    text_only_cleared = client.patch(url, json={"text": None}).json()
    assert text_only_cleared["corrected_text"] is None
    assert text_only_cleared["corrected_polygon"] is not None
    all_cleared = client.patch(url, json={"polygon": None}).json()
    assert all_cleared["corrected_polygon"] is None and all_cleared["corrected_at"] is None
    assert all_cleared["raw_polygon"] == region["raw_polygon"]


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"text": "   "}, "invalid_text"),
        ({"text": "x" * 5001}, "invalid_text"),
        ({"polygon": [[0, 0], [10, 10]]}, "invalid_polygon"),
        ({"polygon": [[0, 0], [10, 10], [20, 20]]}, "invalid_polygon"),
        ({"polygon": [[0, 0], [900, 0], [900, 10]]}, "polygon_out_of_bounds"),
        ({"polygon": [[-1, 0], [10, 0], [10, 10]]}, "polygon_out_of_bounds"),
    ],
)
def test_invalid_corrections_are_rejected_and_change_nothing(setup, body, code):
    client, _, project_id, asset = setup
    run_id = start(client, project_id, asset["id"]).json()["id"]
    region = regions(client, project_id, run_id)[0]
    url = f"/api/v1/projects/{project_id}/ocr-runs/{run_id}/regions/{region['id']}"
    response = client.patch(url, json=body)
    assert response.status_code == 422 and response.json()["error"]["code"] == code
    assert client.get(url).json() == region


def test_runs_regions_and_corrections_survive_a_restart(make_client, settings):
    provider = FakeOcrProvider([detection("bền", rect(10, 10, 60, 12))])
    first = make_client(provider)
    project_id = first.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(first, project_id, make_image()).json()
    run_id = start(first, project_id, asset["id"]).json()["id"]
    region_id = regions(first, project_id, run_id)[0]["id"]
    first.patch(
        f"/api/v1/projects/{project_id}/ocr-runs/{run_id}/regions/{region_id}",
        json={"text": "đã sửa"},
    )

    second = make_client(FakeOcrProvider())
    restored = regions(second, project_id, run_id)[0]
    assert restored["raw_text"] == "bền" and restored["corrected_text"] == "đã sửa"
    assert second.get(f"/api/v1/projects/{project_id}/ocr-runs/{run_id}").json()["status"] == "succeeded"


def test_unfinished_runs_are_failed_when_the_server_restarts(make_client, settings):
    client = make_client(FakeOcrProvider())
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    asset = upload(client, project_id, make_image()).json()
    connection = sqlite3.connect(settings.database_path)
    connection.execute(
        "INSERT INTO ocr_runs (id, project_id, source_asset_id, provider, config_json, status, created_at)"
        " VALUES (?, ?, ?, 'fake', '{}', 'running', '2026-01-01T00:00:00.000Z')",
        ("e" * 32, project_id, asset["id"]),
    )
    connection.commit()
    connection.close()

    restarted = make_client(FakeOcrProvider())
    run = restarted.get(f"/api/v1/projects/{project_id}/ocr-runs/{'e' * 32}").json()
    assert run["status"] == "failed" and run["error_code"] == "interrupted"


def test_deleting_an_asset_or_project_removes_its_ocr_data(setup, settings):
    client, _, project_id, asset = setup
    start(client, project_id, asset["id"])
    client.delete(f"/api/v1/projects/{project_id}/assets/{asset['id']}")
    connection = sqlite3.connect(settings.database_path)
    counts = connection.execute(
        "SELECT (SELECT COUNT(*) FROM ocr_runs), (SELECT COUNT(*) FROM text_regions)"
    ).fetchone()
    connection.close()
    assert counts == (0, 0)
