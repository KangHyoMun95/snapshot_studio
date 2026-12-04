import hashlib
import sqlite3
from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.providers.reconstruction.base import ProviderFailedError, ProviderUnavailableError

from .conftest import make_exif_jpeg, upload
from .fakes import FakeReconstructionProvider

FONT = ImageFont.load_default(size=40)
SIZE = (400, 200)
BACKGROUND = (235, 235, 225)
TEXT_BOX = {"x": 25, "y": 35, "width": 170, "height": 60}


def text_png(background=BACKGROUND, mode="RGB") -> bytes:
    image = Image.new(mode, SIZE, background)
    ImageDraw.Draw(image).text((30, 40), "Sale 50", font=FONT, fill=(30, 30, 40) + ((255,) if mode == "RGBA" else ()))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def pixels(client, url) -> np.ndarray:
    return np.array(Image.open(BytesIO(client.get(url).content)))


@pytest.fixture
def setup(make_recon_client):
    """A project with a text image, a text mask over the text, and a fake + real provider."""
    fake = FakeReconstructionProvider()
    from app.providers.reconstruction import opencv_inpaint

    client = make_recon_client([opencv_inpaint.create_provider(), fake])
    project_id = client.post("/api/v1/projects", json={"name": "Recon"}).json()["id"]
    asset = upload(client, project_id, text_png()).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": TEXT_BOX}},
    ).json()
    return client, fake, project_id, asset, mask


def start(client, project_id, asset_id, mask_ids, **config):
    return client.post(
        f"/api/v1/projects/{project_id}/assets/{asset_id}/reconstruction-runs",
        json={"mask_ids": mask_ids, "config": config},
    )


def run_of(client, project_id, run):
    return client.get(f"/api/v1/projects/{project_id}/reconstruction-runs/{run['id']}").json()


def test_providers_are_listed_with_methods_and_readiness(client):
    listed = {p["name"]: p for p in client.get("/api/v1/reconstruction/providers").json()}
    assert listed["opencv"]["methods"] == ["telea", "navier_stokes", "shiftmap", "fsr_fast"]
    assert listed["opencv"]["ready"] is True and listed["opencv"]["installed"] is True
    assert listed["lama"]["methods"] == ["lama"] and "model_id" in listed["lama"]


def test_text_is_removed_and_everything_else_is_left_alone(setup):
    client, _, project_id, asset, mask = setup
    source_bytes = client.get(asset["content_url"]).content

    queued = start(client, project_id, asset["id"], [mask["id"]], method="telea")
    assert queued.status_code == 202 and queued.json()["status"] == "queued"
    run = run_of(client, project_id, queued.json())
    assert run["status"] == "succeeded", run
    assert run["provider"] == "opencv" and run["method"] == "telea"
    assert run["mask_asset_ids"] == [mask["id"]] and run["config"]["inpaint_radius"] == 3
    assert (run["image_width"], run["image_height"]) == SIZE and run["duration_ms"] >= 0

    output = client.get(f"/api/v1/projects/{project_id}/assets/{run['output_asset_id']}").json()
    assert output["kind"] == "reconstruction" and output["parent_asset_id"] == asset["id"]
    assert (output["width"], output["height"]) == SIZE and output["mime_type"] == "image/png"
    assert run["result_url"] == output["content_url"]

    before = pixels(client, asset["content_url"]).astype(int)
    after = pixels(client, run["result_url"]).astype(int)
    stored_mask = pixels(client, mask["content_url"]) > 0
    expanded = np.array(
        Image.fromarray((stored_mask * 255).astype(np.uint8)).filter(__import__("PIL.ImageFilter", fromlist=["x"]).MaxFilter(5))
    ) > 0
    assert np.array_equal(after[~expanded], before[~expanded])  # outside the mask: identical
    assert np.abs(after[stored_mask] - np.array(BACKGROUND)).mean() < 6  # text is gone
    assert np.abs(before[stored_mask] - np.array(BACKGROUND)).mean() > 20  # it was there
    assert client.get(asset["content_url"]).content == source_bytes  # source untouched


def test_provenance_and_effective_region_are_recorded(setup, settings):
    client, fake, project_id, asset, mask = setup
    run = run_of(client, project_id, start(
        client, project_id, asset["id"], [mask["id"]],
        provider="fake", method="fill", mask_expand_px=3, region_padding_px=10,
    ).json())
    assert run["status"] == "succeeded" and run["model_id"] == "fake-recon-1"
    region = run["effective_region"]
    assert fake.calls[0][0][:2] == (region["height"], region["width"])  # provider got the crop
    assert fake.calls[0][1] == fake.calls[0][0][:2] and fake.calls[0][3].mask_expand_px == 3
    assert run["masked_pixels"] > mask["selected_pixels"]  # the mask was expanded
    assert run["provider_metadata"] == {"fake": True}
    assert run["diagnostics"]["masked_pixels"] == run["masked_pixels"]
    assert region["x"] >= 0 and region["x"] + region["width"] <= SIZE[0]

    connection = sqlite3.connect(settings.database_path)
    row = connection.execute(
        "SELECT operation, source_asset_id, mask_asset_id FROM derivations WHERE asset_id = ?",
        (run["output_asset_id"],),
    ).fetchone()
    assert row == ("text_removal", asset["id"], mask["id"])
    connection.close()


def test_masks_are_combined_and_validated(setup):
    client, fake, project_id, asset, mask = setup
    other = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": {"x": 250, "y": 120, "width": 100, "height": 50}}},
    ).json()  # blank background: an empty mask
    assert other["selected_pixels"] == 0
    both = start(client, project_id, asset["id"], [mask["id"], other["id"]], provider="fake", method="fill")
    assert both.status_code == 202  # the union is not empty

    empty = start(client, project_id, asset["id"], [other["id"]])
    assert empty.status_code == 422 and empty.json()["error"]["code"] == "empty_mask"
    assert start(client, project_id, asset["id"], ["nope"]).status_code == 404
    dup = start(client, project_id, asset["id"], [mask["id"], mask["id"]])
    assert dup.json()["error"]["code"] == "invalid_masks"
    assert start(client, project_id, asset["id"], []).status_code == 422

    soft = client.post(
        f"/api/v1/projects/{project_id}/text-masks/{mask['id']}/soft-mask", json={}
    ).json()
    not_binary = start(client, project_id, asset["id"], [soft["id"]])
    assert not_binary.json()["error"]["code"] == "mask_not_binary"
    foreign_asset = upload(client, project_id, text_png(), filename="b.png").json()
    wrong_image = start(client, project_id, foreign_asset["id"], [mask["id"]])
    assert wrong_image.json()["error"]["code"] == "mask_wrong_image"
    mask_asset = start(client, project_id, mask["id"], [mask["id"]])
    assert mask_asset.json()["error"]["code"] == "invalid_source_asset"
    assert start(client, project_id, "missing", [mask["id"]]).status_code == 404


@pytest.mark.parametrize(
    "config, code",
    [
        ({"provider": "nope"}, "unknown_provider"),
        ({"method": "magic"}, "unknown_method"),
        ({"provider": "fake", "method": "telea"}, "unknown_method"),
    ],
)
def test_configuration_is_validated(setup, config, code):
    client, _, project_id, asset, mask = setup
    response = start(client, project_id, asset["id"], [mask["id"]], **config)
    assert response.status_code == 422 and response.json()["error"]["code"] == code


@pytest.mark.parametrize(
    "config",
    [{"inpaint_radius": 0}, {"mask_expand_px": 65}, {"region_padding_px": -1}, {"feather_px": 99}, {"x": 1}],
)
def test_parameter_ranges_are_enforced(setup, config):
    client, _, project_id, asset, mask = setup
    assert start(client, project_id, asset["id"], [mask["id"]], **config).status_code == 422


@pytest.mark.parametrize(
    "provider_kwargs, code",
    [
        ({"error": ProviderUnavailableError("model missing")}, "reconstruction_provider_unavailable"),
        ({"error": ProviderFailedError("boom")}, "reconstruction_provider_failed"),
        ({"output": np.zeros((3, 3, 3), dtype=np.uint8)}, "reconstruction_invalid_output"),
        ({"output": np.zeros((200, 400, 3), dtype=np.float32)}, "reconstruction_invalid_output"),
        ({"error": RuntimeError("surprise")}, "reconstruction_unexpected_error"),
    ],
)
def test_provider_failures_are_stored_and_leave_no_result(make_recon_client, provider_kwargs, code):
    client = make_recon_client([FakeReconstructionProvider(**provider_kwargs)])
    project_id = client.post("/api/v1/projects", json={"name": "F"}).json()["id"]
    asset = upload(client, project_id, text_png()).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": TEXT_BOX}},
    ).json()
    run = run_of(client, project_id, start(
        client, project_id, asset["id"], [mask["id"]], provider="fake", method="fill"
    ).json())
    assert run["status"] == "failed" and run["error_code"] == code
    assert run["output_asset_id"] is None and run["result_url"] is None
    kinds = [a["kind"] for a in client.get(f"/api/v1/projects/{project_id}/assets").json()]
    assert "reconstruction" not in kinds
    # a failed run does not prevent a later one
    assert start(client, project_id, asset["id"], [mask["id"]], provider="fake", method="fill").status_code == 202


def test_several_configurations_can_be_compared(setup):
    client, _, project_id, asset, mask = setup
    url = f"/api/v1/projects/{project_id}/assets/{asset['id']}/reconstruction-runs/compare"
    configs = [{"method": "telea"}, {"method": "navier_stokes", "inpaint_radius": 5}, {"provider": "fake", "method": "fill"}]
    response = client.post(url, json={"mask_ids": [mask["id"]], "configs": configs})
    assert response.status_code == 202
    queued = response.json()
    assert len(queued) == 3 and len({r["group_id"] for r in queued}) == 1 and queued[0]["group_id"]
    runs = [run_of(client, project_id, r) for r in queued]
    assert all(r["status"] == "succeeded" for r in runs)
    assert len({r["output_asset_id"] for r in runs}) == 3  # each result is its own asset
    assert [r["config"]["inpaint_radius"] for r in runs][:2] == [3, 5]
    assert client.post(url, json={"mask_ids": [mask["id"]], "configs": configs[:1]}).status_code == 422
    bad = client.post(url, json={"mask_ids": [mask["id"]], "configs": [{"method": "telea"}, {"method": "magic"}]})
    assert bad.status_code == 422
    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/reconstruction-runs").json()
    assert {r["id"] for r in listed} == {r["id"] for r in runs}  # none were started by the rejected call


def test_runs_are_listed_newest_first_and_never_overwrite_earlier_results(setup):
    client, _, project_id, asset, mask = setup
    first = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]]).json())
    first_bytes = client.get(first["result_url"]).content
    second = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]], method="navier_stokes").json())
    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/reconstruction-runs").json()
    assert [r["id"] for r in listed] == [second["id"], first["id"]]
    assert first["output_asset_id"] != second["output_asset_id"]
    assert client.get(first["result_url"]).content == first_bytes
    assert client.get(f"/api/v1/projects/{project_id}/reconstruction-runs/missing").status_code == 404
    assert client.get(f"/api/v1/projects/{project_id}/assets/missing/reconstruction-runs").status_code == 404


def test_feathering_only_touches_pixels_next_to_the_mask(make_recon_client):
    # An engine that redraws the whole crop: only the composite decides what changes.
    client = make_recon_client([FakeReconstructionProvider(fill_all=True)])
    project_id = client.post("/api/v1/projects", json={"name": "Feather"}).json()["id"]
    asset = upload(client, project_id, text_png()).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": TEXT_BOX}},
    ).json()
    hard = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]], provider="fake", method="fill", mask_expand_px=0).json())
    soft = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]], provider="fake", method="fill", mask_expand_px=0, feather_px=2).json())
    hard_px, soft_px = pixels(client, hard["result_url"]).astype(int), pixels(client, soft["result_url"]).astype(int)
    source = pixels(client, asset["content_url"]).astype(int)
    stored = pixels(client, mask["content_url"]) > 0
    assert np.array_equal(hard_px[~stored], source[~stored])
    changed_outside = (soft_px != source).any(axis=2) & ~stored
    assert changed_outside.any()  # the blend reaches a little past the mask edge
    far = ~np.array(Image.fromarray((stored * 255).astype(np.uint8)).filter(__import__("PIL.ImageFilter", fromlist=["x"]).MaxFilter(15))).astype(bool)
    assert not changed_outside[far].any()


def test_transparency_is_preserved(make_recon_client):
    from app.providers.reconstruction import opencv_inpaint

    client = make_recon_client([opencv_inpaint.create_provider()])
    project_id = client.post("/api/v1/projects", json={"name": "A"}).json()["id"]
    image = Image.open(BytesIO(text_png(background=BACKGROUND + (255,), mode="RGBA")))
    alpha = np.array(image)[..., 3]
    alpha[:30, :30] = 0  # a transparent corner
    image.putalpha(Image.fromarray(alpha))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    asset = upload(client, project_id, buffer.getvalue()).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": TEXT_BOX}},
    ).json()
    run = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]]).json())
    assert run["status"] == "succeeded"
    result = Image.open(BytesIO(client.get(run["result_url"]).content))
    assert result.mode == "RGBA" and np.array_equal(np.array(result)[..., 3], alpha)


def test_jpeg_with_exif_orientation_gives_a_png_in_displayed_coordinates(make_recon_client):
    from app.providers.reconstruction import opencv_inpaint

    client = make_recon_client([opencv_inpaint.create_provider()])
    project_id = client.post("/api/v1/projects", json={"name": "E"}).json()["id"]
    asset = upload(client, project_id, make_exif_jpeg((60, 40), 6), filename="r.jpg", mime="image/jpeg").json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": {"x": 5, "y": 20, "width": 20, "height": 10}}},
    ).json()  # the image is one flat colour, so the extractor finds nothing: paint by hand
    painted = np.zeros((60, 40), dtype=np.uint8)
    painted[22:28, 8:20] = 255
    buffer = BytesIO()
    Image.fromarray(painted, "L").save(buffer, format="PNG")
    mask = client.post(
        f"/api/v1/projects/{project_id}/text-masks/{mask['id']}/revisions",
        files={"file": ("m.png", buffer.getvalue(), "image/png")},
    ).json()
    run = run_of(client, project_id, start(client, project_id, asset["id"], [mask["id"]]).json())
    assert run["status"] == "succeeded"
    output = client.get(f"/api/v1/projects/{project_id}/assets/{run['output_asset_id']}").json()
    assert (output["width"], output["height"], output["mime_type"]) == (40, 60, "image/png")


def test_unfinished_runs_are_marked_failed_after_a_restart(settings, make_recon_client):
    client = make_recon_client([FakeReconstructionProvider()])
    project_id = client.post("/api/v1/projects", json={"name": "R"}).json()["id"]
    asset = upload(client, project_id, text_png()).json()
    connection = sqlite3.connect(settings.database_path)
    connection.execute(
        "INSERT INTO reconstruction_runs (id, project_id, source_asset_id, mask_asset_ids_json,"
        " provider, method, config_json, status, created_at) VALUES ('r1', ?, ?, '[]', 'fake',"
        " 'fill', '{}', 'running', '2026-01-01T00:00:00Z')",
        (project_id, asset["id"]),
    )
    connection.commit()
    connection.close()
    restarted = make_recon_client([FakeReconstructionProvider()])  # lifespan runs recovery
    run = restarted.get(f"/api/v1/projects/{project_id}/reconstruction-runs/r1").json()
    assert run["status"] == "failed" and run["error_code"] == "interrupted"


def test_original_image_is_never_modified(setup):
    client, _, project_id, asset, mask = setup
    before = hashlib.sha256(client.get(asset["content_url"]).content).hexdigest()
    start(client, project_id, asset["id"], [mask["id"]])
    start(client, project_id, asset["id"], [mask["id"]], provider="fake", method="fill")
    assert hashlib.sha256(client.get(asset["content_url"]).content).hexdigest() == before
