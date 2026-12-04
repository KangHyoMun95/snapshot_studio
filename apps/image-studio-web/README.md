# Image Reconstruction Studio

Image Studio runs as two independent local applications. Use Node.js 22
(`nvm use`), pnpm 10.16.1, and Python 3.11 or later.

## Install

Run from the repository root:

```sh
pnpm install --frozen-lockfile
python3 -m venv apps/image-studio-api/.venv
apps/image-studio-api/.venv/bin/python -m pip install -c apps/image-studio-api/constraints.txt -e 'apps/image-studio-api[test]'
```

## OCR engine (optional, needed for M2)

PaddleOCR is not part of the base install. To run OCR (about 1.3 GB in `.venv`):

```sh
apps/image-studio-api/.venv/bin/python -m pip install -c apps/image-studio-api/constraints.txt -e 'apps/image-studio-api[ocr]'
```

Models (about 230 MB) are downloaded on the first OCR run of each language into
`~/.paddlex`, so the first run needs network access and takes longer. Without
the engine, OCR runs fail with a message explaining this; everything else works.
See [ADR 0003](../../docs/decisions/0003-ocr-provider.md) for limitations,
including limited accuracy of Vietnamese diacritics. After an OCR run, correct
text and region geometry in the review screen (select an image, then **Rà soát OCR**).

## Segmentation engine (optional, needed for M3)

MobileSAM runs on ONNX Runtime, which is not part of the base install (about 30 MB):

```sh
apps/image-studio-api/.venv/bin/python -m pip install -c apps/image-studio-api/constraints.txt -e 'apps/image-studio-api[sam]'
```

The model files (about 45 MB, pinned Hugging Face revision, SHA-256 verified) are
downloaded on the first run into `IMAGE_STUDIO_MODELS_DIR` (default
`<IMAGE_STUDIO_DATA_DIR>/models`), so that run needs network access. Open an image from
a project and select **Tách nền**; draw a box or place foreground/background points, run,
then refine with the add/subtract brush and save a new mask version. See
[ADR 0004](../../docs/decisions/0004-segmentation-provider.md) for limitations.

## Run

From the repository root, start each application in a separate terminal:

```sh
pnpm dev:image-studio:api
```

```sh
pnpm dev:image-studio:web
```

Open http://127.0.0.1:5173. The frontend checks the API when the page loads, then
lists projects. Create a project, open it and upload PNG, JPEG or WebP images.
The health endpoint returns `{"status":"ok","service":"image-studio-api"}`.

```sh
curl --fail http://127.0.0.1:8000/api/v1/health
```

Copy either app's `.env.example` to `.env` in the same directory to customize
its settings. The frontend reads `VITE_IMAGE_STUDIO_API_URL` at startup or build
time. The API accepts `IMAGE_STUDIO_ENVIRONMENT` (`development` or `production`)
and `IMAGE_STUDIO_CORS_ORIGINS` (a JSON array of exact HTTP or HTTPS origins).
`IMAGE_STUDIO_DATA_DIR` (default `data/image-studio`, relative to the API working
directory, gitignored) holds the SQLite database and image files;
`IMAGE_STUDIO_MAX_UPLOAD_BYTES` (25 MiB), `IMAGE_STUDIO_MAX_IMAGE_PIXELS`
(64 000 000) and `IMAGE_STUDIO_MAX_IMAGE_SIDE` (16 384) limit uploads. Back up or
delete `data_dir` to back up or reset Image Studio data. See
[the architecture notes](../../docs/architecture.md).
Development defaults allow port 5173 on loopback. Production defaults to an
empty allowlist. Set explicit origins if the deployed frontend uses a distinct
origin. Restart the respective development server after changing settings.

## Verify

Run from the repository root:

```sh
pnpm --filter @snapshot/image-studio-web test
pnpm --filter @snapshot/image-studio-web build
pnpm exec eslint apps/image-studio-web
(cd apps/image-studio-api && .venv/bin/python -m pytest)
```

Tests that use the real OCR engine are skipped by default; run them with
`IMAGE_STUDIO_RUN_ENGINE_TESTS=1 .venv/bin/python -m pytest tests/test_paddle_engine.py`
(needs the `[ocr]` extra and downloaded models); the MobileSAM and LaMa engine tests need the `[sam]`
extra and the model files in `IMAGE_STUDIO_MODELS_DIR`
(`tests/test_mobile_sam.py`, same variable).

## Text masks (M4)

Open an image and choose **Mặt nạ chữ**. Select an OCR region (run OCR first) or draw a
custom region, pick a method and press **Tạo mask cho vùng này**; the pixel mask of the text
appears over the image. Use **Cọ thêm / Cọ bớt** to fix it by hand, **Tinh chỉnh** for
morphology, **Mask mềm** for a feathered copy and **Gộp mask đã chọn** to merge masks.
Every change is saved as a new revision; **Về mask gốc** returns to the generated mask.
No model is needed (OpenCV only), so nothing is downloaded. The generated mask covers the
text fill; tick _Gồm cả viền và bóng đổ_ to include outlines and shadows (see
`docs/decisions/0005-text-mask-extraction.md`).

## Text removal (M5)

Open an image and choose **Xóa chữ**. Tick the text masks to remove (create them in **Mặt
nạ chữ** first), pick a method and press **Xóa chữ…**, then confirm; nothing is removed
before the confirmation. **So sánh … phương pháp** runs every ready method on the same masks
so you can look at the results side by side (split view, pixel-level zoom, outline of the
region the engine worked on). The original image is never changed; each run is a new image.
The OpenCV methods need nothing extra. **LaMa** needs the `[sam]` extra
(`pip install -e '.[sam]'`) and downloads its model (about 208 MB) on first use, so that
run needs network access. The hidden background is an estimate; see
`docs/decisions/0006-reconstruction-providers.md` for what each method is good at.

## Typography (M6)

Open an image and choose **Kiểu chữ**. Pick a text region and one of its text masks (create
them in **Mặt nạ chữ**), check the text (one line of text per line of text in the image) and
press **Phân tích kiểu chữ**. You get a ranked list of fonts installed on this machine with a
similarity score and preview, and estimates for colour, size, spacing, alignment, rotation,
outline and shadow, each marked _Đo được_ / _Ước đoán_ / _Ứng viên_. Edit any value or press
**Dùng font này**; edited values are marked _Bạn đã xác nhận_ and the estimate is kept
(**Về ước đoán** restores it). The preview draws the text with the current values over the
source. Nothing is downloaded: only fonts on this machine are used. Add other directories
with `IMAGE_STUDIO_FONT_DIRS` (JSON list); fonts uploaded through the API (`POST /api/v1/fonts`)
are stored in `<IMAGE_STUDIO_DATA_DIR>/fonts` and you are responsible for their license. See
`docs/decisions/0007-typography-analysis.md`.

## Troubleshooting

If the frontend reports a connection error, run the health request above
and verify that the frontend URL is listed in the API's CORS configuration.
After correcting the configuration, reload the page or select **Thử lại**.
