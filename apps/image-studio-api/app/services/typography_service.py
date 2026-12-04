import io
import logging
import re
import sqlite3
import time
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.models import AssetKind
from app.domain.segmentation import MaskKind
from app.domain.typography import (
    ANALYSIS_VERSION,
    PROPERTY_NAMES,
    PropertyStatus,
    RunStatus,
    TypographyAnalysis,
    TypographyProperty,
)
from app.processing.font_matching import STRATEGIES, LineObservation, match_fonts
from app.processing.fonts import FontRecord
from app.processing.image_loading import load_oriented
from app.processing.masks import decode_mask_png
from app.processing.text_rendering import (
    BlockPlacement,
    RenderError,
    Shadow,
    TextStyle,
    load_font,
    render_text_layer,
)
from app.processing.typography import (
    analyze_colours,
    detect_lines,
    estimate_alignment,
    estimate_rotation,
    principal_angle,
    rgb_hex,
    rotate_image,
)
from app.repositories.asset_repository import AssetRepository
from app.repositories.ocr_repository import OcrRepository
from app.repositories.segmentation_repository import SegmentationRepository
from app.repositories.typography_repository import TypographyRepository
from app.services.clock import new_id, utc_now
from app.services.font_catalog import FontCatalog
from app.storage import database
from app.storage.database import transaction
from app.storage.filesystem import FileStorage

logger = logging.getLogger(__name__)

MAX_TEXT_LENGTH = 500
CROP_PADDING = 6
MAX_CANDIDATE_FONTS = 600
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

_NUMBERS: dict[str, tuple[float, float]] = {
    "font_size_px": (1, 2000),
    "letter_spacing_px": (-100, 200),
    "line_height_px": (1, 4000),
    "rotation_deg": (-180, 180),
    "fill_opacity": (0, 1),
    "stroke_width_px": (0, 200),
    "shadow_offset_x": (-300, 300),
    "shadow_offset_y": (-300, 300),
    "shadow_blur_px": (0, 100),
    "shadow_opacity": (0, 1),
    "font_weight": (1, 1000),
}
_COLOURS = ("fill_color", "stroke_color", "shadow_color")


def validate_override(name: str, value: Any, catalog: FontCatalog) -> Any:
    """Check one user-supplied value; returns it normalised. Raises ``InvalidInputError``."""
    if name not in PROPERTY_NAMES:
        raise InvalidInputError(f"Unknown property: {name}", "unknown_property")
    if name in _NUMBERS:
        low, high = _NUMBERS[name]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
            raise InvalidInputError(f"{name} must be a number in {low}..{high}", "invalid_value")
        return float(value) if name != "font_weight" else int(value)
    if name in _COLOURS:
        if not isinstance(value, str) or not HEX.match(value):
            raise InvalidInputError(f"{name} must be a #rrggbb colour", "invalid_value")
        return value.lower()
    if name == "text_alignment":
        if value not in ("left", "center", "right"):
            raise InvalidInputError("text_alignment must be left, center or right", "invalid_value")
        return value
    if name == "font_style":
        if value not in ("normal", "italic", "oblique"):
            raise InvalidInputError("font_style must be normal, italic or oblique", "invalid_value")
        return value
    if name == "font_family":
        if not isinstance(value, str) or not 1 <= len(value) <= 120:
            raise InvalidInputError("font_family must be a short string", "invalid_value")
        return value
    if name == "font_ref":
        if not isinstance(value, str) or catalog.get(value) is None:
            raise InvalidInputError("This font is not available", "font_not_found")
        return value
    raise InvalidInputError(f"Cannot set {name}", "unknown_property")  # pragma: no cover


def _font_properties(font: FontRecord) -> dict[str, Any]:
    return {
        "font_family": font.family,
        "font_weight": font.weight,
        "font_style": "italic" if font.italic else "normal",
    }


def effective_properties(
    analysis: TypographyAnalysis, catalog: FontCatalog
) -> dict[str, TypographyProperty]:
    """Estimates with the user's overrides on top. Overridden values are reported as
    ``user_confirmed``; choosing a font file also fills family, weight and style from it
    unless those were overridden themselves."""
    result = dict(analysis.properties)
    for name, value in analysis.overrides.items():
        result[name] = TypographyProperty(value, PropertyStatus.USER_CONFIRMED, 1.0, {"source": "user"})
    font = catalog.get(analysis.overrides["font_ref"]) if "font_ref" in analysis.overrides else None
    if font is not None:
        for name, value in _font_properties(font).items():
            if name not in analysis.overrides:
                result[name] = TypographyProperty(
                    value, PropertyStatus.USER_CONFIRMED, 1.0, {"source": "user", "from": "font_ref"}
                )
    return result


class TypographyService:
    def __init__(
        self,
        connection: sqlite3.Connection,
        storage: FileStorage,
        catalog: FontCatalog,
        settings: Settings,
    ) -> None:
        self._connection = connection
        self._storage = storage
        self._catalog = catalog
        self._settings = settings
        self._assets = AssetRepository(connection)
        self._masks = SegmentationRepository(connection)
        self._ocr = OcrRepository(connection)
        self._repo = TypographyRepository(connection)

    # --- analyses --------------------------------------------------------------------

    def start(
        self,
        project_id: str,
        asset_id: str,
        *,
        mask_id: str,
        text_region_id: str | None,
        text: str | None,
        max_candidates: int,
        refine: int,
        strategy: str,
    ) -> TypographyAnalysis:
        """Validate the request and record a queued analysis; processing is asynchronous."""
        asset = self._assets.get(project_id, asset_id)
        if asset is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        if asset.kind == AssetKind.MASK:
            raise InvalidInputError("A mask cannot be analysed", "invalid_source_asset")
        if strategy not in STRATEGIES:
            raise InvalidInputError(f"Unknown strategy: {strategy}", "invalid_parameters")
        mask = self._masks.get_mask(project_id, mask_id)
        if mask is None:
            raise NotFoundError("Mask not found", "mask_not_found")
        if mask.source_asset_id != asset_id:
            raise InvalidInputError("The mask belongs to another image", "mask_wrong_image")
        if mask.kind != MaskKind.BINARY:
            raise InvalidInputError("Only binary masks can be analysed", "mask_not_binary")
        if mask.selected_pixels == 0:
            raise InvalidInputError("The mask is empty", "empty_mask")
        region_text = None
        if text_region_id is not None:
            region = self._ocr.get_region_by_id(text_region_id)
            if region is None or region.source_asset_id != asset_id:
                raise NotFoundError("Text region not found", "text_region_not_found")
            region_text = region.correction.text if region.correction and region.correction.text else region.text
        chosen = (text if text is not None else region_text) or ""
        chosen = chosen.replace("\r\n", "\n").strip("\n")
        if not chosen.strip():
            raise InvalidInputError("There is no text to analyse: give a region or text", "text_required")
        if len(chosen) > MAX_TEXT_LENGTH:
            raise InvalidInputError(f"The text is limited to {MAX_TEXT_LENGTH} characters", "text_too_long")
        analysis = TypographyAnalysis(
            id=new_id(),
            project_id=project_id,
            source_asset_id=asset_id,
            text_region_id=text_region_id,
            mask_asset_id=mask_id,
            text=chosen,
            status=RunStatus.QUEUED,
            analysis_version=ANALYSIS_VERSION,
            config={"max_candidates": max_candidates, "refine": refine, "strategy": strategy},
            created_at=utc_now(),
        )
        with transaction(self._connection):
            self._repo.insert(analysis)
        return analysis

    def list(self, project_id: str, asset_id: str) -> list[TypographyAnalysis]:
        if self._assets.get(project_id, asset_id) is None:
            raise NotFoundError("Asset not found", "asset_not_found")
        return self._repo.list_for_asset(project_id, asset_id)

    def get(self, project_id: str, analysis_id: str) -> TypographyAnalysis:
        analysis = self._repo.get(project_id, analysis_id)
        if analysis is None:
            raise NotFoundError("Typography analysis not found", "typography_analysis_not_found")
        return analysis

    def effective(self, analysis: TypographyAnalysis) -> dict[str, TypographyProperty]:
        return effective_properties(analysis, self._catalog)

    # --- user corrections ------------------------------------------------------------

    def update_overrides(
        self, project_id: str, analysis_id: str, changes: dict[str, Any]
    ) -> TypographyAnalysis:
        """Set (value) or clear (``None``) user overrides. The estimate is never modified."""
        analysis = self.get(project_id, analysis_id)
        if analysis.status != RunStatus.SUCCEEDED:
            raise ConflictError("The analysis has not finished", "analysis_not_ready")
        overrides = dict(analysis.overrides)
        for name, value in changes.items():
            if value is None:
                if name not in PROPERTY_NAMES:
                    raise InvalidInputError(f"Unknown property: {name}", "unknown_property")
                overrides.pop(name, None)
            else:
                overrides[name] = validate_override(name, value, self._catalog)
        with transaction(self._connection):
            self._repo.save_overrides(analysis_id, overrides, analysis.confirmed_at)
        return self.get(project_id, analysis_id)

    def set_confirmed(self, project_id: str, analysis_id: str, confirmed: bool) -> TypographyAnalysis:
        """Mark the effective typography as reviewed by the user (or take the mark back)."""
        analysis = self.get(project_id, analysis_id)
        if analysis.status != RunStatus.SUCCEEDED:
            raise ConflictError("The analysis has not finished", "analysis_not_ready")
        with transaction(self._connection):
            self._repo.save_overrides(analysis_id, analysis.overrides, utc_now() if confirmed else None)
        return self.get(project_id, analysis_id)

    # --- rendering for comparison ----------------------------------------------------

    def render(self, project_id: str, analysis_id: str) -> tuple[bytes, dict[str, int]]:
        """PNG (RGBA, transparent) of the analysed text drawn with the *effective*
        typography, sized and placed like the analysed crop, plus the crop's box in the
        image. A missing font is an error: nothing is substituted."""
        analysis = self.get(project_id, analysis_id)
        if analysis.status != RunStatus.SUCCEEDED:
            raise ConflictError("The analysis has not finished", "analysis_not_ready")
        layout = analysis.observations.get("layout")
        if not layout:
            raise ConflictError("The analysis has no text layout to render", "no_layout")
        values = {name: prop.value for name, prop in self.effective(analysis).items()}
        ref = values.get("font_ref")
        font = self._catalog.get(ref) if ref else None
        if font is None:
            raise ConflictError(
                f"The font {values.get('font_family') or ''} is not available on this machine".strip(),
                "font_missing",
            )
        crop = layout["crop"]
        try:
            png = _render_png(analysis.text, values, font, layout)
        except RenderError as error:
            raise InvalidInputError(str(error), "render_failed") from error
        return png, {"x": crop[0], "y": crop[1], "width": crop[2], "height": crop[3]}


def _hex_rgb(value: str) -> tuple[int, int, int]:
    return int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16)


def _style_from(values: dict[str, Any], font: FontRecord) -> TextStyle:
    size = float(values.get("font_size_px") or 24.0)
    stroke_width = float(values.get("stroke_width_px") or 0.0)
    shadow = None
    opacity = values.get("shadow_opacity")
    has_shadow = values.get("shadow_color") is not None or values.get("shadow_offset_x") is not None
    if has_shadow and (opacity is None or opacity > 0):
        shadow = Shadow(
            _hex_rgb(values.get("shadow_color") or "#000000"),
            float(values.get("shadow_offset_x") or 0.0),
            float(values.get("shadow_offset_y") or 0.0),
            float(values.get("shadow_blur_px") or 0.0),
            float(opacity if opacity is not None else 1.0),
        )
    return TextStyle(
        font_path=font.path,
        face_index=font.face_index,
        size_px=size,
        letter_spacing_px=float(values.get("letter_spacing_px") or 0.0),
        line_height_px=float(values["line_height_px"]) if values.get("line_height_px") else None,
        alignment=values.get("text_alignment") or "left",
        fill_rgb=_hex_rgb(values.get("fill_color") or "#000000"),
        fill_opacity=float(values.get("fill_opacity") if values.get("fill_opacity") is not None else 1.0),
        stroke_rgb=_hex_rgb(values.get("stroke_color") or "#000000") if stroke_width >= 0.5 else None,
        stroke_width_px=stroke_width,
        shadow=shadow,
    )


def _render_png(text: str, values: dict[str, Any], font: FontRecord, layout: dict[str, Any]) -> bytes:
    style = _style_from(values, font)
    frame_w, frame_h = layout["frame"]
    block = layout["block"]
    loaded = load_font(font.path, font.face_index, style.size_px)
    first_line = text.split("\n")[0]
    bearing = float(loaded.getbbox(first_line, anchor="ls")[0]) if first_line else 0.0
    left = block["left"] - bearing if style.alignment == "left" else block["left"]
    placement = BlockPlacement(left, block["right"] - block["left"], layout["first_baseline"])
    layer = np.array(render_text_layer(text, style, (frame_w, frame_h), placement))

    crop_w, crop_h = layout["crop"][2], layout["crop"][3]
    forward = np.array(layout["forward_matrix"], dtype=np.float64)
    inverse = cv2.invertAffineTransform(forward)
    centre_d = np.array([(block["left"] + block["right"]) / 2, (block["top"] + block["bottom"]) / 2])
    centre_c = inverse @ np.array([centre_d[0], centre_d[1], 1.0])
    rotation = float(values.get("rotation_deg") or 0.0)
    matrix = cv2.getRotationMatrix2D((float(centre_d[0]), float(centre_d[1])), -rotation, 1.0)
    matrix[:, 2] += centre_c - centre_d
    placed = cv2.warpAffine(layer, matrix, (crop_w, crop_h), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0, 0))
    buffer = io.BytesIO()
    Image.fromarray(placed, "RGBA").save(buffer, format="PNG")
    return buffer.getvalue()


# --- background execution ------------------------------------------------------------------


def execute_typography_analysis(settings: Settings, catalog: FontCatalog, analysis_id: str) -> None:
    """Process a queued analysis. Never raises: failures are stored on the analysis."""
    connection = database.connect(settings.database_path)
    try:
        _execute(connection, FileStorage(settings.data_dir), catalog, analysis_id)
    except Exception:
        logger.exception("Typography analysis %s crashed outside the guarded section", analysis_id)
    finally:
        connection.close()


def _confidence(value: float) -> float:
    return round(float(min(max(value, 0.0), 1.0)), 2)


def _execute(
    connection: sqlite3.Connection, storage: FileStorage, catalog: FontCatalog, analysis_id: str
) -> None:
    repo = TypographyRepository(connection)
    analysis = repo.get_by_id(analysis_id)
    if analysis is None or analysis.status != RunStatus.QUEUED:
        return
    started = time.perf_counter()
    with transaction(connection):
        repo.mark_running(analysis_id, utc_now())

    def fail(code: str, message: str) -> None:
        with transaction(connection):
            repo.mark_failed(
                analysis_id,
                error_code=code,
                error_message=message,
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
            )

    assets = AssetRepository(connection)
    asset = assets.get(analysis.project_id, analysis.source_asset_id)
    mask_asset = assets.get(analysis.project_id, analysis.mask_asset_id) if analysis.mask_asset_id else None
    if asset is None or mask_asset is None:
        fail("asset_not_found", "The image or the mask no longer exists")
        return
    try:
        region = None
        if analysis.text_region_id:
            region = OcrRepository(connection).get_region_by_id(analysis.text_region_id)
        image = np.array(load_oriented(storage.resolve(asset.storage_path)).convert("RGB"), dtype=np.uint8)
        mask = decode_mask_png(storage.resolve(mask_asset.storage_path).read_bytes())
        if mask.shape != image.shape[:2]:
            fail("mask_wrong_size", "The mask size differs from the image")
            return
        result = analyze(image, mask, analysis, region.rotation_degrees if region else None, catalog)
    except (OSError, ValueError) as error:
        logger.exception("Typography analysis %s could not read its inputs", analysis_id)
        fail("image_unreadable", f"The image or mask could not be read: {error}")
        return
    except Exception:
        logger.exception("Unexpected typography analysis failure for %s", analysis_id)
        fail("typography_unexpected_error", "The analysis failed unexpectedly")
        return
    try:
        with transaction(connection):
            repo.mark_succeeded(
                analysis_id,
                properties=result["properties"],
                candidates=result["candidates"],
                observations=result["observations"],
                provider_metadata=result["metadata"],
                finished_at=utc_now(),
                duration_ms=round((time.perf_counter() - started) * 1000),
            )
    except Exception:
        logger.exception("Could not store typography analysis %s", analysis_id)
        fail("typography_storage_failed", "The analysis could not be saved")


def analyze(
    image: np.ndarray,
    mask: np.ndarray,
    analysis: TypographyAnalysis,
    region_rotation: float | None,
    catalog: FontCatalog,
) -> dict[str, Any]:
    """The whole analysis as plain data. Pure apart from reading the font catalog."""
    height, width = mask.shape
    rows, columns = np.flatnonzero((mask > 0).any(axis=1)), np.flatnonzero((mask > 0).any(axis=0))
    left = max(int(columns[0]) - CROP_PADDING, 0)
    top = max(int(rows[0]) - CROP_PADDING, 0)
    right = min(int(columns[-1]) + 1 + CROP_PADDING, width)
    bottom = min(int(rows[-1]) + 1 + CROP_PADDING, height)
    crop = np.ascontiguousarray(image[top:bottom, left:right])
    crop_mask = np.ascontiguousarray(mask[top:bottom, left:right])
    warnings: list[str] = []

    # rotation
    rotation = estimate_rotation(crop_mask, region_rotation)
    pca_angle, elongation = principal_angle(crop_mask)
    rotation_confidence = 0.9 if region_rotation is not None or elongation >= 1.5 else 0.4
    if rotation_confidence < 0.5:
        warnings.append("rotation_uncertain_short_text")

    # colours, outline, shadow
    colours = analyze_colours(crop, crop_mask)

    # layout in the de-rotated frame
    fill_mask = colours.fill_mask if colours.fill_mask is not None else crop_mask
    deskewed, forward = rotate_image(fill_mask, -rotation)
    lines = detect_lines(deskewed)
    text_lines = analysis.text.split("\n")
    layout_ok = bool(lines) and len(lines) == len(text_lines)
    if not layout_ok:
        warnings.append("line_count_mismatch")

    # font candidates
    candidates: list[dict[str, Any]] = []
    ranked = []
    fonts_considered = 0
    if layout_ok:
        usable = [f for f in catalog.all() if f.supports(analysis.text)]
        fonts_considered = len(usable)
        if not usable:
            warnings.append("no_font_covers_text")
        else:
            observations = []
            for line, text in zip(lines, text_lines, strict=True):
                band = deskewed[line.y0 : line.y1, line.x0 : line.x1] > 0
                observations.append(LineObservation(band, text))
            ranked = match_fonts(
                observations,
                usable[:MAX_CANDIDATE_FONTS],
                analysis.config.get("strategy", "iou"),
                analysis.config.get("refine", 16),
            )
    for candidate in ranked[: analysis.config.get("max_candidates", 8)]:
        font = candidate.font
        candidates.append(
            {
                "font_ref": font.id,
                "family": font.family,
                "style": font.style,
                "weight": font.weight,
                "italic": font.italic,
                "source": font.source,
                "license": font.license,
                "score": round(candidate.score, 4),
                "size_px": round(candidate.size_px, 2),
                "letter_spacing_px": round(candidate.letter_spacing_px, 2),
                "refined": candidate.metrics.get("refined", False),
            }
        )

    properties = _properties(colours, rotation, rotation_confidence, pca_angle, elongation, lines, ranked, fonts_considered, analysis)
    block = (
        {
            "left": min(line.x0 for line in lines),
            "right": max(line.x1 for line in lines),
            "top": min(line.y0 for line in lines),
            "bottom": max(line.y1 for line in lines),
        }
        if lines
        else None
    )
    inverse = cv2.invertAffineTransform(forward)

    def to_image(x: float, y: float) -> list[float]:
        point = inverse @ np.array([x, y, 1.0])
        return [round(float(point[0]) + left, 2), round(float(point[1]) + top, 2)]

    line_data = [
        {
            "bbox": [line.x0, line.y0, line.x1 - line.x0, line.y1 - line.y0],
            "baseline_y": round(line.baseline, 2),
            "baseline": [to_image(line.x0, line.baseline), to_image(line.x1, line.baseline)],
            "text": text_lines[i] if layout_ok else None,
        }
        for i, line in enumerate(lines)
    ]
    observations_out: dict[str, Any] = {
        "crop": [left, top, right - left, bottom - top],
        "text_width_px": block and block["right"] - block["left"],
        "text_height_px": block and block["bottom"] - block["top"],
        "line_count": len(lines),
        "expected_line_count": len(text_lines),
        "lines": line_data,
        "palette": [[rgb_hex(rgb), round(share, 3)] for rgb, share in colours.palette],
        "background_color": rgb_hex(colours.background_rgb) if colours.background_rgb else None,
        "notes": colours.notes,
        "warnings": warnings,
        "fonts_considered": fonts_considered,
    }
    if layout_ok and block:
        observations_out["layout"] = {
            "crop": [left, top, right - left, bottom - top],
            "frame": [int(deskewed.shape[1]), int(deskewed.shape[0])],
            "forward_matrix": [[float(v) for v in row] for row in forward],
            "block": block,
            "first_baseline": lines[0].baseline,
        }
    return {
        "properties": properties,
        "candidates": candidates,
        "observations": observations_out,
        "metadata": {
            "library": "opencv+pillow",
            "matching_strategy": analysis.config.get("strategy", "iou"),
            "analysis_version": ANALYSIS_VERSION,
        },
    }


def _properties(colours, rotation, rotation_confidence, pca_angle, elongation, lines, ranked, fonts_considered, analysis) -> dict[str, TypographyProperty]:
    E, O, C = PropertyStatus.ESTIMATED, PropertyStatus.OBSERVED, PropertyStatus.CANDIDATE
    props: dict[str, TypographyProperty] = {}
    props["rotation_deg"] = TypographyProperty(
        round(rotation, 2), O, rotation_confidence,
        {"method": "row_projection_sharpness", "principal_axis_deg": round(pca_angle, 2), "elongation": round(elongation, 2)},
    )
    props["fill_color"] = TypographyProperty(
        rgb_hex(colours.fill_rgb), O, 0.9,
        {"method": "median_of_interior_pixels", "palette": [[rgb_hex(c), round(s, 3)] for c, s in colours.palette]},
    )
    props["fill_opacity"] = TypographyProperty(
        1.0, E, None, {"note": "opacity cannot be separated from colour in a raster image; assumed opaque"}
    )
    if colours.stroke_rgb is not None:
        props["stroke_color"] = TypographyProperty(rgb_hex(colours.stroke_rgb), E, colours.stroke_confidence, {"method": "kmeans_outline_cluster"})
        props["stroke_width_px"] = TypographyProperty(colours.stroke_width_px, E, colours.stroke_confidence, {"method": "outline_area_over_perimeter"})
    else:
        props["stroke_color"] = TypographyProperty(None, E, None, {"detected": False})
        props["stroke_width_px"] = TypographyProperty(None, E, None, {"detected": False})
    shadow = colours.shadow
    if shadow is not None:
        evidence = {"method": "displaced_copy_of_the_text"}
        props["shadow_color"] = TypographyProperty(rgb_hex(shadow.rgb), E, shadow.confidence, evidence)
        props["shadow_offset_x"] = TypographyProperty(shadow.dx, E, shadow.confidence, evidence)
        props["shadow_offset_y"] = TypographyProperty(shadow.dy, E, shadow.confidence, evidence)
        props["shadow_blur_px"] = TypographyProperty(shadow.blur_px, E, round(shadow.confidence * 0.6, 2), {"method": "gaussian_fit", "note": "coarse"})
        props["shadow_opacity"] = TypographyProperty(1.0, E, None, {"note": "colour and opacity are not separable; the colour is the observed one"})
    else:
        for name in ("shadow_color", "shadow_offset_x", "shadow_offset_y", "shadow_blur_px", "shadow_opacity"):
            props[name] = TypographyProperty(None, E, None, {"detected": False})
    alignment, alignment_confidence = estimate_alignment(lines)
    props["text_alignment"] = TypographyProperty(
        alignment, E, alignment_confidence,
        {"method": "line_edge_alignment"} if alignment else {"note": "needs at least two lines"},
    )
    if len(lines) >= 2:
        gaps = np.diff([line.baseline for line in lines])
        props["line_height_px"] = TypographyProperty(
            round(float(np.median(gaps)), 2), E, 0.8, {"method": "median_baseline_distance", "baselines": [round(l.baseline, 1) for l in lines]}
        )
    else:
        props["line_height_px"] = TypographyProperty(None, E, None, {"note": "needs at least two lines"})
    if ranked:
        best = ranked[0]
        margin = best.score - ranked[1].score if len(ranked) > 1 else None
        evidence = {
            "score": round(best.score, 4),
            "margin_to_second": None if margin is None else round(margin, 4),
            "strategy": analysis.config.get("strategy", "iou"),
            "fonts_considered": fonts_considered,
            "note": "similarity ranking of local fonts, not an identification",
        }
        confidence = _confidence(best.score * (0.6 + 0.4 * min((margin or 0.0) / 0.05, 1.0)))
        props["font_ref"] = TypographyProperty(best.font.id, C, confidence, evidence)
        props["font_family"] = TypographyProperty(best.font.family, C, confidence, evidence)
        props["font_weight"] = TypographyProperty(best.font.weight, C, confidence, evidence)
        props["font_style"] = TypographyProperty("italic" if best.font.italic else "normal", C, confidence, evidence)
        props["font_size_px"] = TypographyProperty(round(best.size_px, 2), E, _confidence(best.score * 0.9), {"method": "fit_of_best_candidate", "depends_on": "font_ref"})
        props["letter_spacing_px"] = TypographyProperty(round(best.letter_spacing_px, 2), E, _confidence(best.score * 0.8), {"method": "ink_width_of_best_candidate", "depends_on": "font_ref"})
    else:
        for name in ("font_ref", "font_family", "font_weight", "font_style", "font_size_px", "letter_spacing_px"):
            props[name] = TypographyProperty(None, C if name.startswith("font_") and name != "font_size_px" else E, None, {"note": "no font candidate"})
        if lines:
            height = float(max(l.y1 - l.y0 for l in lines))
            props["font_size_px"] = TypographyProperty(round(height * 0.75, 1), E, 0.2, {"method": "ink_height_x_0.75", "note": "rough; no font to fit"})
    return props


def recover_interrupted_typography_analyses(settings: Settings) -> None:
    connection = database.connect(settings.database_path)
    try:
        with transaction(connection):
            TypographyRepository(connection).fail_unfinished(utc_now())
    finally:
        connection.close()

