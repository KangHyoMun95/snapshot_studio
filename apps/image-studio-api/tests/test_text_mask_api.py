import hashlib
import sqlite3
from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from .conftest import make_exif_jpeg, upload
from .fakes import FakeOcrProvider, FakeSegmentationProvider, detection, rect

FONT = ImageFont.load_default(size=40)
SIZE = (400, 200)
TEXT_ORIGIN = (30, 40)


def text_png() -> tuple[bytes, np.ndarray, tuple[int, int, int, int]]:
    image = Image.new("RGB", SIZE, (235, 235, 225))
    layer = Image.new("L", SIZE, 0)
    ImageDraw.Draw(image).text(TEXT_ORIGIN, "Sale 50", font=FONT, fill=(30, 30, 40))
    ImageDraw.Draw(layer).text(TEXT_ORIGIN, "Sale 50", font=FONT, fill=255)
    left, top, right, bottom = FONT.getbbox("Sale 50")
    box = (TEXT_ORIGIN[0] + left, TEXT_ORIGIN[1] + top, right - left, bottom - top)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue(), np.array(layer) > 127, box


def png_bytes(array: np.ndarray) -> bytes:
    buffer = BytesIO()
    Image.fromarray(array, "L").save(buffer, format="PNG")
    return buffer.getvalue()


def pixels(client, mask) -> np.ndarray:
    return np.array(Image.open(BytesIO(client.get(mask["content_url"]).content)))


def revise(client, project_id, mask_id, data):
    return client.post(
        f"/api/v1/projects/{project_id}/text-masks/{mask_id}/revisions",
        files={"file": ("mask.png", data, "image/png")},
    )


@pytest.fixture
def setup(make_client):
    data, truth, box = text_png()
    x, y, w, h = box
    provider = FakeOcrProvider([detection("Sale 50", rect(x - 3, y - 3, w + 6, h + 6))])
    client = make_client(provider)
    project_id = client.post("/api/v1/projects", json={"name": "Text"}).json()["id"]
    asset = upload(client, project_id, data).json()
    run = client.post(
        f"/api/v1/projects/{project_id}/assets/{asset['id']}/ocr-runs", json={}
    ).json()
    region = client.get(f"/api/v1/projects/{project_id}/ocr-runs/{run['id']}/regions").json()[0]
    return client, project_id, asset, region, truth, box


def generate(client, project_id, asset_id, **body):
    return client.post(f"/api/v1/projects/{project_id}/assets/{asset_id}/text-masks", json=body)


def test_mask_is_generated_from_an_ocr_region_in_original_coordinates(setup):
    client, project_id, asset, region, truth, box = setup
    response = generate(client, project_id, asset["id"], text_region_id=region["id"])
    assert response.status_code == 201
    mask = response.json()

    assert (mask["width"], mask["height"]) == SIZE and mask["kind"] == "binary"
    assert mask["root_mask_id"] == mask["id"] and mask["revision"] == 0
    assert mask["parent_mask_id"] is None and mask["origin"] == "provider"
    assert mask["text_region_id"] == region["id"] and mask["operation"] == "generate"
    assert mask["method"] == "local_contrast" and mask["parameters"]["padding_px"] == 2
    assert mask["region_polygon"] == region["raw_polygon"]
    assert mask["provider_metadata"]["library"] == "opencv"
    assert mask["warnings"] == []

    array = pixels(client, mask)
    assert array.shape == (SIZE[1], SIZE[0]) and set(np.unique(array)) <= {0, 255}
    assert int((array > 0).sum()) == mask["selected_pixels"] > 0
    inter = ((array > 0) & truth).sum()
    assert inter / ((array > 0) | truth).sum() > 0.85  # text pixels, not the box
    x, y, w, h = box
    assert (array > 0).sum() < 0.6 * w * h


def test_corrected_region_geometry_is_used_and_recorded(setup):
    client, project_id, asset, region, *_ = setup
    corrected = [[40, 30], [120, 30], [120, 80], [40, 80]]
    client.patch(
        f"/api/v1/projects/{project_id}/ocr-runs/{region['run_id']}/regions/{region['id']}",
        json={"polygon": corrected},
    )
    mask = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    assert mask["region_polygon"] == [[float(x), float(y)] for x, y in corrected]
    columns = np.nonzero((pixels(client, mask) > 0).any(axis=0))[0]
    assert columns.min() >= 38 and columns.max() < 122  # only the corrected area (+ padding)


@pytest.mark.parametrize(
    "custom",
    [
        {"bounding_box": {"x": 25, "y": 35, "width": 170, "height": 55}},
        {"polygon": [[25, 35], [195, 35], [195, 90], [25, 90]]},
        {"rotated_box": {"center_x": 110, "center_y": 62, "width": 170, "height": 55, "angle_degrees": 0}},
    ],
)
def test_custom_regions_are_accepted_in_three_shapes(setup, custom):
    client, project_id, asset, _, truth, _ = setup
    response = generate(client, project_id, asset["id"], custom_region=custom)
    assert response.status_code == 201
    mask = response.json()
    assert mask["text_region_id"] is None and mask["selected_pixels"] > 0
    array = pixels(client, mask) > 0
    assert (array & truth).sum() / (array | truth).sum() > 0.85


def test_region_selection_is_validated(setup):
    client, project_id, asset, region, *_ = setup
    box = {"bounding_box": {"x": 5, "y": 5, "width": 20, "height": 20}}
    assert generate(client, project_id, asset["id"]).status_code == 422
    both = generate(client, project_id, asset["id"], text_region_id=region["id"], custom_region=box)
    assert both.status_code == 422 and both.json()["error"]["code"] == "invalid_region"
    unknown = generate(client, project_id, asset["id"], text_region_id="missing")
    assert unknown.status_code == 404 and unknown.json()["error"]["code"] == "text_region_not_found"
    outside = generate(
        client, project_id, asset["id"],
        custom_region={"bounding_box": {"x": 900, "y": 900, "width": 10, "height": 10}},
    )
    assert outside.status_code == 422 and outside.json()["error"]["code"] == "region_outside_image"
    two = generate(
        client, project_id, asset["id"],
        custom_region={**box, "polygon": [[0, 0], [5, 0], [5, 5]]},
    )
    assert two.status_code == 422
    bad = generate(client, project_id, asset["id"], custom_region=box, params={"method": "magic"})
    assert bad.status_code == 422
    too_big = generate(client, project_id, asset["id"], custom_region=box, params={"padding_px": 500})
    assert too_big.status_code == 422
    assert generate(client, "missing", asset["id"], custom_region=box).status_code == 404


def test_region_of_another_image_is_refused(setup):
    client, project_id, asset, region, *_ = setup
    other = upload(client, project_id, text_png()[0], filename="other.png").json()
    response = generate(client, project_id, other["id"], text_region_id=region["id"])
    assert response.status_code == 404 and response.json()["error"]["code"] == "text_region_not_found"


def test_empty_result_is_stored_with_a_warning(setup):
    client, project_id, asset, *_ = setup
    blank = generate(  # a region over plain background: nothing to extract
        client, project_id, asset["id"],
        custom_region={"bounding_box": {"x": 250, "y": 120, "width": 100, "height": 40}},
    ).json()
    assert blank["selected_pixels"] == 0
    assert "no_text_pixels_found" in blank["warnings"]


def test_processing_parameters_change_the_result_and_are_recorded(setup):
    client, project_id, asset, region, *_ = setup
    plain = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    grown = generate(
        client, project_id, asset["id"], text_region_id=region["id"],
        params={"refine": {"expand_px": 2}, "padding_px": 5, "method": "color_distance"},
    ).json()
    assert grown["selected_pixels"] > plain["selected_pixels"]
    assert grown["parameters"]["refine"]["expand_px"] == 2 and grown["method"] == "color_distance"
    assert grown["root_mask_id"] != plain["root_mask_id"]  # separate lineages, nothing replaced


def test_revisions_keep_the_generated_mask_and_form_a_lineage(setup, settings):
    client, project_id, asset, region, *_ = setup
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    root_bytes = client.get(root["content_url"]).content

    refined = client.post(
        f"/api/v1/projects/{project_id}/text-masks/{root['id']}/refine",
        json={"refine": {"dilate_px": 1}},
    )
    assert refined.status_code == 201
    refined = refined.json()
    assert refined["revision"] == 1 and refined["parent_mask_id"] == root["id"]
    assert refined["root_mask_id"] == root["id"] and refined["operation"] == "refine"
    assert refined["selected_pixels"] > root["selected_pixels"]
    assert refined["parameters"]["refine_applied"]["dilate_px"] == 1
    assert refined["text_region_id"] == region["id"] and refined["method"] == root["method"]

    painted = pixels(client, refined).copy()
    painted[10:20, 10:20] = 255
    edited = revise(client, project_id, refined["id"], png_bytes(painted))
    assert edited.status_code == 201
    edited = edited.json()
    assert edited["revision"] == 2 and edited["parent_mask_id"] == refined["id"]
    assert edited["origin"] == "user_edit" and edited["operation"] == "edit"
    assert np.array_equal(pixels(client, edited), painted)

    # Listing the lineage from any member gives every revision, generated mask first.
    for member in (root, refined, edited):
        listed = client.get(
            f"/api/v1/projects/{project_id}/text-masks/{member['id']}/revisions"
        ).json()
        assert [m["id"] for m in listed] == [root["id"], refined["id"], edited["id"]]
    # The generated mask is still byte for byte what it was.
    assert client.get(root["content_url"]).content == root_bytes
    stored = settings.data_dir / "projects" / project_id
    assert any(stored.rglob(f"{root['id']}*"))

    fetched = client.get(f"/api/v1/projects/{project_id}/text-masks/{edited['id']}").json()
    assert fetched == edited
    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks").json()
    assert [m["id"] for m in listed] == [root["id"], refined["id"], edited["id"]]


def test_uploaded_edits_are_validated(setup):
    client, project_id, asset, region, *_ = setup
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    good = pixels(client, root)

    def code(response):
        assert response.status_code == 422
        return response.json()["error"]["code"]

    assert code(revise(client, project_id, root["id"], png_bytes(good[:10, :10]))) == "mask_wrong_size"
    soft = good.copy()
    soft[0, 0] = 100
    assert code(revise(client, project_id, root["id"], png_bytes(soft))) == "mask_not_binary"
    assert code(revise(client, project_id, root["id"], b"not an image")) == "mask_invalid"
    assert code(revise(client, project_id, root["id"], b"")) == "empty_file"
    assert revise(client, project_id, "missing", png_bytes(good)).status_code == 404
    count = client.get(f"/api/v1/projects/{project_id}/text-masks/{root['id']}/revisions").json()
    assert len(count) == 1  # nothing was stored by the failed attempts


def test_text_masks_are_separate_from_segmentation_masks(setup):
    client, project_id, asset, region, *_ = setup
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    listed = client.get(f"/api/v1/projects/{project_id}/assets/{asset['id']}/masks").json()
    assert listed == []  # the segmentation list does not show text masks
    # ... and the segmentation revision endpoint refuses to branch a text mask lineage
    rejected = client.post(
        f"/api/v1/projects/{project_id}/masks/{root['id']}/revisions",
        files={"file": ("m.png", png_bytes(pixels(client, root)), "image/png")},
    )
    assert rejected.status_code == 409 and rejected.json()["error"]["code"] == "mask_is_text_mask"
    # the generic mask lookup still works (it is a mask)
    assert client.get(f"/api/v1/projects/{project_id}/masks/{root['id']}").status_code == 200


def test_combining_selected_masks(setup):
    client, project_id, asset, _, *_ = setup
    left = generate(
        client, project_id, asset["id"],
        custom_region={"bounding_box": {"x": 25, "y": 35, "width": 80, "height": 55}},
    ).json()
    right = generate(
        client, project_id, asset["id"],
        custom_region={"bounding_box": {"x": 100, "y": 35, "width": 100, "height": 55}},
    ).json()
    url = f"/api/v1/projects/{project_id}/assets/{asset['id']}/text-masks/combine"
    response = client.post(url, json={"mask_ids": [left["id"], right["id"]]})
    assert response.status_code == 201
    combined = response.json()
    expected = (pixels(client, left) > 0) | (pixels(client, right) > 0)
    assert np.array_equal(pixels(client, combined) > 0, expected)
    assert combined["operation"] == "combine" and combined["source_mask_ids"] == [left["id"], right["id"]]
    assert combined["root_mask_id"] == combined["id"] and combined["text_region_id"] is None

    inter = client.post(url, json={"mask_ids": [left["id"], right["id"]], "operation": "intersection"})
    assert inter.json()["selected_pixels"] <= min(left["selected_pixels"], right["selected_pixels"])
    # the inputs are untouched
    assert client.get(f"/api/v1/projects/{project_id}/text-masks/{left['id']}").json() == left

    assert client.post(url, json={"mask_ids": [left["id"]]}).status_code == 422
    dup = client.post(url, json={"mask_ids": [left["id"], left["id"]]})
    assert dup.json()["error"]["code"] == "duplicate_mask"
    missing = client.post(url, json={"mask_ids": [left["id"], "nope"]})
    assert missing.status_code == 404
    other = upload(client, project_id, text_png()[0], filename="b.png").json()
    foreign = generate(
        client, project_id, other["id"],
        custom_region={"bounding_box": {"x": 25, "y": 35, "width": 80, "height": 55}},
    ).json()
    mixed = client.post(url, json={"mask_ids": [left["id"], foreign["id"]]})
    assert mixed.json()["error"]["code"] == "masks_from_different_images"


def test_soft_blending_mask_is_a_distinct_non_editable_artefact(setup):
    client, project_id, asset, region, *_ = setup
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    binary_before = client.get(root["content_url"]).content
    response = client.post(
        f"/api/v1/projects/{project_id}/text-masks/{root['id']}/soft-mask", json={"feather_px": 1.5}
    )
    assert response.status_code == 201
    soft = response.json()
    assert soft["kind"] == "soft" and soft["operation"] == "soften"
    assert soft["parent_mask_id"] == root["id"] and soft["root_mask_id"] == soft["id"]
    assert soft["parameters"] == {"feather_px": 1.5, "kernel": "gaussian"}
    values = np.unique(pixels(client, soft))
    assert len(values) > 2  # partial coverage exists, unlike the binary mask
    assert client.get(root["content_url"]).content == binary_before

    base = f"/api/v1/projects/{project_id}"
    refine = client.post(f"{base}/text-masks/{soft['id']}/refine", json={"refine": {"dilate_px": 1}})
    assert refine.status_code == 422 and refine.json()["error"]["code"] == "mask_not_editable"
    assert revise(client, project_id, soft["id"], png_bytes(pixels(client, root))).status_code == 422
    again = client.post(f"{base}/text-masks/{soft['id']}/soft-mask", json={})
    assert again.status_code == 422
    combine = client.post(
        f"{base}/assets/{asset['id']}/text-masks/combine", json={"mask_ids": [root["id"], soft["id"]]}
    )
    assert combine.status_code == 422
    # the soft mask is not mixed into the binary lineage
    lineage = client.get(f"{base}/text-masks/{root['id']}/revisions").json()
    assert [m["id"] for m in lineage] == [root["id"]]
    assert client.post(f"{base}/text-masks/{root['id']}/soft-mask", json={"feather_px": -1}).status_code == 422


def test_exif_oriented_images_use_displayed_coordinates(make_client):
    client = make_client(FakeOcrProvider([]))
    project_id = client.post("/api/v1/projects", json={"name": "Exif"}).json()["id"]
    asset = upload(client, project_id, make_exif_jpeg((60, 40), 6), filename="r.jpg", mime="image/jpeg").json()
    assert (asset["width"], asset["height"]) == (40, 60)  # displayed size
    mask = generate(
        client, project_id, asset["id"],
        custom_region={"bounding_box": {"x": 2, "y": 50, "width": 30, "height": 9}},
    ).json()
    assert (mask["width"], mask["height"]) == (40, 60)


def test_database_rows_follow_the_lineage(setup, settings):
    client, project_id, asset, region, *_ = setup
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    client.post(
        f"/api/v1/projects/{project_id}/text-masks/{root['id']}/refine", json={"refine": {"erode_px": 1}}
    )
    connection = sqlite3.connect(settings.database_path)
    rows = connection.execute(
        "SELECT operation, root_mask_id FROM text_masks ORDER BY operation"
    ).fetchall()
    assert rows == [("generate", root["id"]), ("refine", root["id"])]
    assert connection.execute("SELECT COUNT(*) FROM masks").fetchone()[0] == 2
    connection.close()


def test_original_image_is_never_modified(setup, settings):
    client, project_id, asset, region, *_ = setup
    before = hashlib.sha256(client.get(asset["content_url"]).content).hexdigest()
    root = generate(client, project_id, asset["id"], text_region_id=region["id"]).json()
    client.post(f"/api/v1/projects/{project_id}/text-masks/{root['id']}/refine", json={"refine": {}})
    assert hashlib.sha256(client.get(asset["content_url"]).content).hexdigest() == before
