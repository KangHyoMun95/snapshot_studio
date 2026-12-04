import sqlite3
from pathlib import Path

import pytest

from app.processing.fonts import FontFormatError, discover_fonts, read_font_faces

from .conftest import DEJAVU_DIR


def test_font_metadata_is_read_from_the_font_itself(font_dir):
    faces = read_font_faces(font_dir / "DejaVuSerif-Bold.ttf", "configured")
    assert len(faces) == 1
    font = faces[0]
    assert font.family == "DejaVu Serif" and font.weight == 700 and not font.italic
    assert font.source == "configured" and font.size_bytes > 100_000
    assert font.license and "Bitstream" in font.license or "DejaVu" in (font.license or "")
    assert len(font.id) == 16 and str(font_dir) not in font.id


def test_character_coverage_comes_from_the_cmap(font_dir):
    (font,) = read_font_faces(font_dir / "DejaVuSans.ttf", "configured")
    assert font.supports("Hello World 123") and font.supports("Xin chào Việt Nam")
    assert font.has_codepoint(ord("A")) and not font.has_codepoint(0x4E2D)  # no CJK in DejaVu
    assert not font.supports("中文")
    assert font.supports("   \n ")  # whitespace never needs a glyph


def test_discovery_skips_files_that_are_not_fonts_and_finds_every_face(font_dir, tmp_path):
    (font_dir / "notes.txt").write_text("hello")
    (font_dir / "broken.ttf").write_bytes(b"not a font at all")
    (font_dir / "truncated.ttf").write_bytes((font_dir / "DejaVuSans.ttf").read_bytes()[:200])
    fonts = discover_fonts([(font_dir, "configured"), (tmp_path / "missing", "system")])
    assert sorted(f.full_name for f in fonts) == sorted(
        ["DejaVu Sans", "DejaVu Sans Bold", "DejaVu Serif", "DejaVu Serif Bold"]
    )
    assert len({f.id for f in fonts}) == 4


def test_a_damaged_font_is_rejected_with_a_clear_error(tmp_path):
    path = tmp_path / "x.ttf"
    path.write_bytes(b"\x00\x01\x00\x00" + b"\x00" * 20)
    with pytest.raises(FontFormatError):
        read_font_faces(path, "user")
    path.write_bytes(b"GIF89a....")
    with pytest.raises(FontFormatError):
        read_font_faces(path, "user")


def test_fonts_are_listed_without_server_paths(typo_client, font_dir):
    fonts = typo_client.get("/api/v1/fonts").json()
    assert len(fonts) == 4 and {f["source"] for f in fonts} == {"configured"}
    assert all(str(font_dir) not in str(f) for f in fonts)
    assert typo_client.get("/api/v1/fonts", params={"family": "serif"}).json()[0]["family"] == "DejaVu Serif"
    assert typo_client.get("/api/v1/fonts", params={"text": "中"}).json() == []
    bold = next(f for f in fonts if f["style"] == "Bold" and "Serif" in f["family"])
    preview = typo_client.get(f"/api/v1/fonts/{bold['id']}/preview", params={"text": "Hi", "size": 24})
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/png"
    assert typo_client.get("/api/v1/fonts/nope/preview").status_code == 404


def test_system_fonts_are_not_scanned_when_disabled(typo_client):
    assert all(f["source"] != "system" for f in typo_client.get("/api/v1/fonts").json())


def test_upload_validates_stores_and_removes_user_fonts(typo_client, typo_settings):
    data = (DEJAVU_DIR / "DejaVuSansMono.ttf").read_bytes() if (DEJAVU_DIR / "DejaVuSansMono.ttf").is_file() else None
    if data is None:
        pytest.skip("DejaVu Sans Mono is not installed")
    response = typo_client.post(
        "/api/v1/fonts",
        files={"file": ("mono.ttf", data, "font/ttf")},
        data={"license_note": "Bitstream Vera license, checked by me"},
    )
    assert response.status_code == 201
    (font,) = response.json()
    assert font["source"] == "user" and font["license_note"] == "Bitstream Vera license, checked by me"
    assert any(f["id"] == font["id"] for f in typo_client.get("/api/v1/fonts").json())
    stored = list(typo_settings.user_fonts_dir.glob("*.ttf"))
    assert len(stored) == 1 and stored[0].read_bytes() == data

    again = typo_client.post("/api/v1/fonts", files={"file": ("mono.ttf", data, "font/ttf")})
    assert again.status_code == 409 and again.json()["error"]["code"] == "font_exists"
    for name, payload in (("a.txt", b"hello"), ("b.ttf", b"junk bytes"), ("c.ttf", b"")):
        bad = typo_client.post("/api/v1/fonts", files={"file": (name, payload, "font/ttf")})
        assert bad.status_code in (422, 400) and bad.json()["error"]["code"] in ("unsupported_font", "empty_file")
    assert len(list(typo_settings.user_fonts_dir.iterdir())) == 1  # rejected files leave nothing behind

    assert typo_client.delete(f"/api/v1/fonts/{font['id']}").status_code == 204
    assert not list(typo_settings.user_fonts_dir.glob("*.ttf"))
    assert all(f["id"] != font["id"] for f in typo_client.get("/api/v1/fonts").json())
    connection = sqlite3.connect(typo_settings.database_path)
    assert connection.execute("SELECT COUNT(*) FROM user_fonts").fetchone()[0] == 0
    connection.close()
    system = typo_client.get("/api/v1/fonts").json()[0]
    assert typo_client.delete(f"/api/v1/fonts/{system['id']}").status_code == 409
    assert typo_client.delete("/api/v1/fonts/nope").status_code == 404
