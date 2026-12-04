import io
import sqlite3
import time
from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from .conftest import upload

LINE_ONE, LINE_TWO = "Grand Sale", "Today only"
FILL, OUTLINE = (255, 225, 50), (20, 20, 40)


def poster(font_dir, *, stroke=2, shadow=False, size=(520, 200)):
    font = ImageFont.truetype(str(font_dir / "DejaVuSerif-Bold.ttf"), 56)
    image = Image.new("RGB", size, (40, 90, 170))
    draw = ImageDraw.Draw(image)
    if shadow:
        for y, text in ((30, LINE_ONE), (110, LINE_TWO)):
            draw.text((36, y + 6), text, font=font, fill=(150, 220, 150))
    for y, text in ((30, LINE_ONE), (110, LINE_TWO)):
        draw.text((30, y), text, font=font, fill=FILL, stroke_width=stroke, stroke_fill=OUTLINE if stroke else None)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


@pytest.fixture
def setup(typo_client, font_dir):
    client = typo_client
    project_id = client.post("/api/v1/projects", json={"name": "Typo"}).json()["id"]
    asset = upload(client, project_id, poster(font_dir)).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={
            "custom_region": {"bounding_box": {"x": 15, "y": 10, "width": 490, "height": 180}},
            "params": {"method": "color_distance", "threshold": 14, "padding_px": 2},
        },
    ).json()
    return client, project_id, asset, mask


def analyse(client, project_id, asset_id, mask_id, **extra):
    response = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset_id}/typography-analyses",
        json={"mask_id": mask_id, "text": f"{LINE_ONE}\n{LINE_TWO}", **extra},
    )
    return response


def fetch(client, project_id, analysis_id):
    return client.get(f"/api/v1/projects/{project_id}/typography-analyses/{analysis_id}").json()


@pytest.fixture
def analysis(setup):
    client, project_id, asset, mask = setup
    queued = analyse(client, project_id, asset["id"], mask["id"])
    assert queued.status_code == 202 and queued.json()["status"] == "queued"
    return fetch(client, project_id, queued.json()["id"])


def test_visual_properties_are_measured_with_status_confidence_and_evidence(analysis):
    assert analysis["status"] == "succeeded", analysis["error_message"]
    est = analysis["estimated"]
    assert est["fill_color"]["value"] == "#ffe132" and est["fill_color"]["status"] == "observed"
    assert est["fill_color"]["evidence"]["method"] == "median_of_interior_pixels"
    assert est["stroke_color"]["value"] == "#141428" and est["stroke_color"]["status"] == "estimated"
    assert 1.5 <= est["stroke_width_px"]["value"] <= 3.2
    assert est["rotation_deg"]["status"] == "observed" and abs(est["rotation_deg"]["value"]) <= 0.5
    assert est["fill_opacity"]["value"] == 1.0 and est["fill_opacity"]["confidence"] is None
    assert est["shadow_color"]["value"] is None and est["shadow_color"]["evidence"] == {"detected": False}
    assert 76 <= est["line_height_px"]["value"] <= 84  # lines are 80 px apart
    assert est["text_alignment"]["value"] == "left"
    obs = analysis["observations"]
    assert obs["line_count"] == 2 and len(obs["lines"]) == 2 and obs["warnings"] == []
    assert obs["lines"][0]["text"] == LINE_ONE and len(obs["lines"][0]["baseline"]) == 2
    assert obs["background_color"] == "#285aaa" and "layout" not in obs
    assert set(est) >= {"font_ref", "font_family", "font_weight", "font_style", "font_size_px", "letter_spacing_px", "shadow_blur_px", "stroke_width_px"}


def test_font_candidates_are_a_ranked_similarity_list_not_an_identity(analysis, font_dir):
    est = analysis["estimated"]
    assert est["font_family"]["value"] == "DejaVu Serif" and est["font_weight"]["value"] == 700
    assert est["font_ref"]["status"] == "candidate" and "not an identification" in est["font_ref"]["evidence"]["note"]
    assert 53 <= est["font_size_px"]["value"] <= 58 and est["font_size_px"]["status"] == "estimated"
    candidates = analysis["candidates"]
    assert [c["style"] for c in candidates[:2]] == ["Bold", "Book"]
    assert candidates[0]["score"] > candidates[1]["score"] and candidates[0]["score"] <= 1
    assert all(c["source"] == "configured" and c["font_ref"] for c in candidates)
    assert est["font_ref"]["evidence"]["margin_to_second"] > 0
    assert str(font_dir) not in str(analysis)  # no server paths in the response


def test_overrides_win_are_marked_confirmed_and_keep_the_estimate(setup, analysis):
    client, project_id, asset, mask = setup
    base = f"/api/v1/projects/{project_id}/typography-analyses/{analysis['id']}"
    sans = next(c for c in client.get("/api/v1/fonts").json() if c["family"] == "DejaVu Sans" and c["style"] == "Bold")
    response = client.patch(
        base + "/overrides",
        json={"overrides": {"fill_color": "#FF0000", "font_size_px": 60, "font_ref": sans["id"], "stroke_width_px": 0}},
    )
    assert response.status_code == 200
    updated = response.json()
    eff, est = updated["effective"], updated["estimated"]
    assert eff["fill_color"] == {"value": "#ff0000", "status": "user_confirmed", "confidence": 1.0, "evidence": {"source": "user"}}
    assert est["fill_color"]["value"] == "#ffe132" and est["fill_color"]["status"] == "observed"  # estimate kept
    assert eff["font_family"]["value"] == "DejaVu Sans" and eff["font_family"]["status"] == "user_confirmed"
    assert est["font_family"]["value"] == "DejaVu Serif"
    assert eff["stroke_color"]["status"] == "estimated" and eff["rotation_deg"]["status"] == "observed"
    assert updated["overrides"]["font_size_px"] == 60.0 and updated["confirmed_at"] is None

    cleared = client.patch(base + "/overrides", json={"overrides": {"fill_color": None, "font_ref": None}}).json()
    assert cleared["effective"]["fill_color"]["status"] == "observed"
    assert cleared["effective"]["font_family"]["value"] == "DejaVu Serif"
    assert set(cleared["overrides"]) == {"font_size_px", "stroke_width_px"}

    confirmed = client.put(base + "/confirmation", json={"confirmed": True}).json()
    assert confirmed["confirmed_at"]
    assert client.put(base + "/confirmation", json={"confirmed": False}).json()["confirmed_at"] is None


@pytest.mark.parametrize(
    "overrides, code",
    [
        ({"nope": 1}, "unknown_property"),
        ({"fill_color": "red"}, "invalid_value"),
        ({"fill_opacity": 3}, "invalid_value"),
        ({"font_size_px": "big"}, "invalid_value"),
        ({"font_size_px": True}, "invalid_value"),
        ({"text_alignment": "justify"}, "invalid_value"),
        ({"font_style": "heavy"}, "invalid_value"),
        ({"font_ref": "missing-font"}, "font_not_found"),
        ({"shadow_blur_px": -1}, "invalid_value"),
    ],
)
def test_invalid_overrides_are_rejected_and_nothing_is_saved(setup, analysis, overrides, code):
    client, project_id, *_ = setup
    base = f"/api/v1/projects/{project_id}/typography-analyses/{analysis['id']}"
    response = client.patch(base + "/overrides", json={"overrides": {"fill_color": "#00ff00", **overrides}})
    assert response.status_code == 422 and response.json()["error"]["code"] == code
    assert fetch(client, project_id, analysis["id"])["overrides"] == {}
    assert client.patch(base + "/overrides", json={"overrides": {}}).status_code == 422
    assert client.patch(base + "/overrides", json={"overrides": {"nope": None}}).status_code == 422


def test_render_draws_the_effective_typography_over_the_analysed_crop(setup, analysis, font_dir):
    client, project_id, asset, mask = setup
    base = f"/api/v1/projects/{project_id}/typography-analyses/{analysis['id']}"
    response = client.get(base + "/render")
    assert response.status_code == 200 and response.headers["content-type"] == "image/png"
    crop = analysis["crop"]
    assert (int(response.headers["x-crop-width"]), int(response.headers["x-crop-height"])) == (crop["width"], crop["height"])
    rendered = np.array(Image.open(BytesIO(response.content)))
    assert rendered.shape == (crop["height"], crop["width"], 4)

    source = np.array(Image.open(BytesIO(client.get(asset["content_url"]).content)).convert("RGB"))
    stored_mask = np.array(Image.open(BytesIO(client.get(mask["content_url"]).content))) > 0
    window = (slice(crop["y"], crop["y"] + crop["height"]), slice(crop["x"], crop["x"] + crop["width"]))
    ink = rendered[..., 3] > 127
    observed = stored_mask[window]
    iou = (ink & observed).sum() / (ink | observed).sum()
    assert iou > 0.75  # the estimate reproduces the text pixels

    # overrides change the render: a different colour and size
    client.patch(base + "/overrides", json={"overrides": {"fill_color": "#00ff00", "font_size_px": 30}})
    changed = np.array(Image.open(BytesIO(client.get(base + "/render").content)))
    assert (changed[..., 3] > 127).sum() < 0.6 * ink.sum()
    greens = changed[(changed[..., 3] == 255)]
    assert (greens[:, 1] == 255).any()


def test_a_font_that_is_no_longer_available_is_reported_not_replaced(setup, analysis, typo_settings, font_dir):
    client, project_id, *_ = setup
    ref = analysis["estimated"]["font_ref"]["value"]
    for path in font_dir.glob("DejaVuSerif-Bold.ttf"):
        path.unlink()
    client.post("/api/v1/fonts/rescan")
    response = client.get(f"/api/v1/projects/{project_id}/typography-analyses/{analysis['id']}/render")
    assert response.status_code == 409 and response.json()["error"]["code"] == "font_missing"
    assert "DejaVu Serif" in response.json()["error"]["message"]
    still = fetch(client, project_id, analysis["id"])  # the analysis itself is untouched
    assert still["estimated"]["font_ref"]["value"] == ref and still["status"] == "succeeded"


def test_shadow_is_detected_and_rendered(typo_client, font_dir):
    client = typo_client
    project_id = client.post("/api/v1/projects", json={"name": "Shadow"}).json()["id"]
    asset = upload(client, project_id, poster(font_dir, stroke=0, shadow=True)).json()
    mask = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": {"x": 15, "y": 10, "width": 490, "height": 180}},
              "params": {"method": "color_distance", "threshold": 14, "padding_px": 2}},
    ).json()
    queued = analyse(client, project_id, asset["id"], mask["id"]).json()
    result = fetch(client, project_id, queued["id"])
    est = result["estimated"]
    assert result["status"] == "succeeded"
    assert est["stroke_width_px"]["value"] is None
    assert abs(est["shadow_offset_x"]["value"] - 6) <= 1 and abs(est["shadow_offset_y"]["value"] - 6) <= 1
    assert est["shadow_color"]["value"] == "#96dc96" and est["shadow_color"]["status"] == "estimated"
    assert client.get(f"/api/v1/projects/{project_id}/typography-analyses/{queued['id']}/render").status_code == 200


def test_text_comes_from_the_region_or_the_request_and_is_required(setup, make_client):
    client, project_id, asset, mask = setup
    base = f"/api/v1/projects/{project_id}/assets/{asset['id']}/typography-analyses"
    assert client.post(base, json={"mask_id": mask["id"]}).json()["error"]["code"] == "text_required"
    assert client.post(base, json={"mask_id": mask["id"], "text": "   "}).status_code == 422
    assert client.post(base, json={"mask_id": mask["id"], "text": "x" * 501}).status_code == 422
    assert client.post(base, json={"mask_id": mask["id"], "text_region_id": "nope"}).json()["error"]["code"] == "text_region_not_found"


def test_request_validation(setup):
    client, project_id, asset, mask = setup
    base = f"/api/v1/projects/{project_id}/assets/{asset['id']}/typography-analyses"
    body = {"text": "Hi"}
    assert client.post(base, json={**body, "mask_id": "missing"}).status_code == 404
    assert client.post(base, json={**body, "mask_id": mask["id"], "strategy": "magic"}).status_code == 422
    assert client.post(base, json={**body, "mask_id": mask["id"], "max_candidates": 0}).status_code == 422
    assert client.post(base, json={**body, "mask_id": mask["id"], "bogus": 1}).status_code == 422
    soft = client.post(f"/api/v1/projects/{project_id}/text-masks/{mask['id']}/soft-mask", json={}).json()
    assert client.post(base, json={**body, "mask_id": soft["id"]}).json()["error"]["code"] == "mask_not_binary"
    empty = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks",
        json={"custom_region": {"bounding_box": {"x": 480, "y": 150, "width": 30, "height": 30}}},
    ).json()
    assert empty["selected_pixels"] == 0
    assert client.post(base, json={**body, "mask_id": empty["id"]}).json()["error"]["code"] == "empty_mask"
    assert client.post(f"/api/v1/projects/{project_id}/assets/{mask['id']}/typography-analyses", json={**body, "mask_id": mask["id"]}).json()["error"]["code"] == "invalid_source_asset"


def test_a_line_count_mismatch_skips_matching_but_still_measures_colours(setup):
    client, project_id, asset, mask = setup
    queued = analyse(client, project_id, asset["id"], mask["id"], text="Only one line").json()
    result = fetch(client, project_id, queued["id"])
    assert result["status"] == "succeeded" and result["candidates"] == []
    assert "line_count_mismatch" in result["observations"]["warnings"]
    assert result["estimated"]["font_ref"]["value"] is None
    assert result["estimated"]["fill_color"]["value"] == "#ffe132"
    assert client.get(f"/api/v1/projects/{project_id}/typography-analyses/{queued['id']}/render").json()["error"]["code"] == "no_layout"


def test_text_no_font_covers_is_reported(setup):
    client, project_id, asset, mask = setup
    queued = analyse(client, project_id, asset["id"], mask["id"], text="中文\n中文").json()
    result = fetch(client, project_id, queued["id"])
    assert result["candidates"] == [] and "no_font_covers_text" in result["observations"]["warnings"]


def test_analyses_are_listed_newest_first_and_never_change_the_source(setup):
    client, project_id, asset, mask = setup
    before = client.get(asset["content_url"]).content
    first = analyse(client, project_id, asset["id"], mask["id"]).json()
    second = analyse(client, project_id, asset["id"], mask["id"], max_candidates=2).json()
    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/typography-analyses").json()
    assert [a["id"] for a in listed] == [second["id"], first["id"]]
    assert len(fetch(client, project_id, second["id"])["candidates"]) == 2
    assert client.get(asset["content_url"]).content == before
    assert client.get(f"/api/v1/projects/{project_id}/typography-analyses/missing").status_code == 404
    assert client.get(f"/api/v1/projects/{project_id}/assets/missing/typography-analyses").status_code == 404


def test_analysis_records_what_it_was_based_on_and_survives_a_restart(setup, typo_settings):
    client, project_id, asset, mask = setup
    first = fetch(client, project_id, analyse(client, project_id, asset["id"], mask["id"]).json()["id"])
    assert first["mask_asset_id"] == mask["id"] and first["source_asset_id"] == asset["id"]
    assert first["analysis_version"] == 1 and first["config"]["strategy"] == "edge"
    assert first["provider_metadata"]["matching_strategy"] == "edge" and first["duration_ms"] >= 0
    connection = sqlite3.connect(typo_settings.database_path)
    connection.execute(
        "INSERT INTO typography_analyses (id, project_id, source_asset_id, text, status,"
        " analysis_version, config_json, created_at) VALUES ('stuck', ?, ?, 'x', 'running', 1, '{}', 'now')",
        (project_id, asset["id"]),
    )
    connection.commit()
    connection.close()
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(typo_settings)) as restarted:
        stuck = restarted.get(f"/api/v1/projects/{project_id}/typography-analyses/stuck").json()
        assert stuck["status"] == "failed" and stuck["error_code"] == "interrupted"
        kept = restarted.get(f"/api/v1/projects/{project_id}/typography-analyses/{first['id']}").json()
        assert kept["estimated"] == first["estimated"] and kept["candidates"] == first["candidates"]
