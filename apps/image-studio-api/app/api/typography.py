from fastapi import APIRouter, BackgroundTasks, Form, Query, Response, UploadFile, status

from app.api.deps import FontCatalogDep, SettingsDep, TypographyServiceDep
from app.core.errors import NotFoundError
from app.processing.text_rendering import RenderError, TextStyle, load_font
from app.schemas.typography import (
    AnalysisCreate,
    AnalysisResponse,
    ConfirmUpdate,
    FontResponse,
    OverridesUpdate,
)
from app.services.typography_service import execute_typography_analysis

router = APIRouter(tags=["typography"])
projects = "/projects/{project_id}"


# --- fonts ----------------------------------------------------------------------------------


@router.get("/fonts")
def list_fonts(
    catalog: FontCatalogDep,
    family: str | None = Query(None, max_length=120),
    text: str | None = Query(None, max_length=200, description="Only fonts covering this text"),
) -> list[FontResponse]:
    """Fonts found on this machine (system, configured directories, uploaded)."""
    fonts = catalog.all()
    if family:
        fonts = [f for f in fonts if family.lower() in f.family.lower()]
    if text:
        fonts = [f for f in fonts if f.supports(text)]
    return [FontResponse.from_domain(f) for f in fonts]


@router.post("/fonts/rescan")
def rescan_fonts(catalog: FontCatalogDep) -> list[FontResponse]:
    return [FontResponse.from_domain(f) for f in catalog.rescan()]


@router.post("/fonts", status_code=status.HTTP_201_CREATED)
def upload_font(
    file: UploadFile,
    catalog: FontCatalogDep,
    settings: SettingsDep,
    license_note: str | None = Form(None, max_length=500),
) -> list[FontResponse]:
    """Add a font file (.ttf, .otf, .ttc). The file is kept in the data directory; nothing is
    downloaded or installed system-wide. You are responsible for having the right to use it."""
    data = file.file.read(40 * 1024 * 1024 + 1)
    faces = catalog.add_user_font(file.filename or "font.ttf", data, license_note)
    return [FontResponse.from_domain(f, license_note) for f in faces]


@router.delete("/fonts/{font_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_font(font_id: str, catalog: FontCatalogDep) -> Response:
    catalog.delete_user_font(font_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/fonts/{font_id}/preview")
def preview_font(
    font_id: str,
    catalog: FontCatalogDep,
    text: str = Query("Aa Bb 123", min_length=1, max_length=80),
    size: int = Query(32, ge=8, le=120),
) -> Response:
    """PNG preview of ``text`` in the font (black on transparent)."""
    import io

    from PIL import Image, ImageDraw

    font = catalog.get(font_id)
    if font is None:
        raise NotFoundError("Font not found", "font_not_found")
    if not font.supports(text):
        text = "".join(ch for ch in text if ch.isspace() or font.has_codepoint(ord(ch))) or "Aa"
    try:
        loaded = load_font(font.path, font.face_index, float(size))
    except RenderError as error:
        raise NotFoundError(str(error), "font_unusable") from error
    ascent, descent = loaded.getmetrics()
    image = Image.new("RGBA", (int(loaded.getlength(text)) + 16, ascent + descent + 12), (0, 0, 0, 0))
    ImageDraw.Draw(image).text((8, 6 + ascent), text, font=loaded, fill=(20, 20, 30, 255), anchor="ls")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return Response(buffer.getvalue(), media_type="image/png", headers={"Cache-Control": "max-age=3600"})


# --- analyses -------------------------------------------------------------------------------


@router.post(
    projects + "/assets/{asset_id}/typography-analyses", status_code=status.HTTP_202_ACCEPTED
)
def start_analysis(
    project_id: str,
    asset_id: str,
    payload: AnalysisCreate,
    background_tasks: BackgroundTasks,
    service: TypographyServiceDep,
    catalog: FontCatalogDep,
    settings: SettingsDep,
) -> AnalysisResponse:
    """Queue an analysis of the text under a text mask: colours, outline, shadow, rotation,
    lines and a ranked list of local font candidates. Everything is an estimate."""
    analysis = service.start(
        project_id,
        asset_id,
        mask_id=payload.mask_id,
        text_region_id=payload.text_region_id,
        text=payload.text,
        max_candidates=payload.max_candidates,
        refine=payload.refine,
        strategy=payload.strategy,
    )
    background_tasks.add_task(execute_typography_analysis, settings, catalog, analysis.id)
    return AnalysisResponse.from_domain(analysis, service.effective(analysis))


@router.get(projects + "/assets/{asset_id}/typography-analyses")
def list_analyses(
    project_id: str, asset_id: str, service: TypographyServiceDep
) -> list[AnalysisResponse]:
    return [
        AnalysisResponse.from_domain(a, service.effective(a)) for a in service.list(project_id, asset_id)
    ]


@router.get(projects + "/typography-analyses/{analysis_id}")
def get_analysis(project_id: str, analysis_id: str, service: TypographyServiceDep) -> AnalysisResponse:
    analysis = service.get(project_id, analysis_id)
    return AnalysisResponse.from_domain(analysis, service.effective(analysis))


@router.patch(projects + "/typography-analyses/{analysis_id}/overrides")
def update_overrides(
    project_id: str, analysis_id: str, payload: OverridesUpdate, service: TypographyServiceDep
) -> AnalysisResponse:
    """Set (value) or clear (null) the user's overrides. The estimate is never modified."""
    analysis = service.update_overrides(project_id, analysis_id, payload.overrides)
    return AnalysisResponse.from_domain(analysis, service.effective(analysis))


@router.put(projects + "/typography-analyses/{analysis_id}/confirmation")
def confirm_analysis(
    project_id: str, analysis_id: str, payload: ConfirmUpdate, service: TypographyServiceDep
) -> AnalysisResponse:
    """Record that the user reviewed the effective typography (or withdraw it)."""
    analysis = service.set_confirmed(project_id, analysis_id, payload.confirmed)
    return AnalysisResponse.from_domain(analysis, service.effective(analysis))


@router.get(projects + "/typography-analyses/{analysis_id}/render")
def render_analysis(project_id: str, analysis_id: str, service: TypographyServiceDep) -> Response:
    """The analysed text drawn with the effective typography as a transparent PNG with the
    size of the analysed crop (see `X-Crop-*` headers for where the crop is in the image).
    409 `font_missing` when the chosen font is not available: nothing is substituted."""
    png, crop = service.render(project_id, analysis_id)
    return Response(
        png,
        media_type="image/png",
        headers={
            "Cache-Control": "no-store",
            **{f"X-Crop-{key.capitalize()}": str(value) for key, value in crop.items()},
        },
    )
