# Image Studio architecture

Image Studio has two local entry points. The React workspace in
`apps/image-studio-web` talks to the FastAPI app in `apps/image-studio-api`
through the versioned HTTP contract under `/api/v1`.

The frontend belongs to the existing pnpm workspace. The backend installs
into its own Python virtual environment. Both bind to loopback during local
development. See the [M0 integration decision](decisions/0001-image-studio-foundation.md)
and the [development guide](../apps/image-studio-web/README.md).

## Backend layers (`apps/image-studio-api/app`)

```text
api/            routes: HTTP wiring only
services/       use cases: validation, ordering of file and database writes
repositories/   SQL for projects and assets
storage/        SQLite connection/migrations/transactions, filesystem storage
processing/     deterministic image inspection (Pillow), geometry, OCR normalization
providers/      replaceable OCR and segmentation provider contracts and their adapters
domain/         Project, Asset, AssetKind (no FastAPI/SQLite/Pillow imports)
schemas/        Pydantic request/response models
core/           settings, application errors
```

## Data

- SQLite file `<data_dir>/image-studio.sqlite3`, separate from the Snapshot
  Studio database. The schema version lives in `PRAGMA user_version`; each
  migration in `storage/database.py` upgrades one version inside a
  transaction. Foreign keys are enforced; deleting a project cascades to its
  assets.
- Files live under `<data_dir>/projects/<project_id>/<kind directory>/<asset_id>.<ext>`.
  Directories are created on first write. The database stores the relative
  path only; the API never returns it.
- `data_dir` defaults to `data/image-studio` relative to the API working
  directory (`apps/image-studio-api/data/image-studio`, gitignored).

## Consistency and safety

- Upload: validate bytes, write the file (atomic, read-only, never overwrites),
  then insert the row; if the insert fails the file is removed. Delete: commit
  the row removal first, then remove the file, so a row never points at a
  missing file. A failed file removal leaves an unreferenced file, never a
  dangling row.
- Paths are built from server-generated hex identifiers, resolved against the
  storage root and rejected if they are absolute, contain `..`, or leave the
  root through symlinks.
- Uploaded content is decoded with Pillow. Format, MIME type and extension come
  from the decoded content, never from the client. Dimensions are checked from
  the header before decoding. Original bytes are stored unchanged.
- Errors share one shape: `{"error": {"code", "message"}}`.

## API summary

| Method and path                                       | Purpose                         |
| ----------------------------------------------------- | ------------------------------- |
| `POST/GET /api/v1/projects`                           | create, list                    |
| `GET/PATCH/DELETE /api/v1/projects/{id}`              | retrieve, rename/update, delete |
| `POST/GET /api/v1/projects/{id}/assets`               | upload (multipart `file`), list |
| `GET/DELETE /api/v1/projects/{id}/assets/{asset_id}`  | metadata, delete                |
| `GET /api/v1/projects/{id}/assets/{asset_id}/content` | image bytes                     |

## Frontend (`apps/image-studio-web/src`)

`lib/api` (client and typed calls), `hooks` (`useRequest`, hash routing),
`features/projects` and `features/assets` (screens), `components/ui` (dialog,
status messages). Navigation uses the URL hash (`#/`, `#/projects/<id>`), so no
router dependency is needed yet.

## OCR (M2)

- `providers/ocr/base.py` defines `OcrProvider.recognize(image, config)`, which
  returns `RawDetection`s in the pixel coordinates of the image it was given.
  `processing/ocr_normalization.py` validates them, maps them back to the
  original image (`ResizeTransform`), clips, orders and computes the bounding
  box and rotation. A malformed detection is dropped and reported in the run's
  `warnings`; a malformed response fails the run.
- Tables `ocr_runs` and `text_regions` (migration 2). Runs are never
  overwritten; each run keeps its provider, model id, configuration, status,
  duration, warnings and error. Regions store the raw output and, in separate
  `corrected_*` columns, the user's corrected text and polygon.
- **Coordinates** are original-image pixels of the EXIF-oriented image (what a
  browser displays), origin top-left, bounding boxes half-open
  `x, y, width, height`. The frontend keeps zoom and pan in a `ViewTransform`
  (`lib/coordinates/view-transform.ts`); one Konva `Group` carries it, so edits
  come back in image coordinates and nothing screen-based is persisted.
- Frontend: `features/ocr` (review page, canvas, run panel, region list and
  detail), route `#/projects/<id>/assets/<asset id>`.

## Segmentation (M3)

- `providers/segmentation/base.py` defines `SegmentationProvider.segment(image, prompts,
config, image_key)` and `ProviderCapabilities` (point prompts, box prompt, soft mask,
  prompt required, max points). The service validates prompts against the image and the
  capabilities and rejects what a provider cannot do; nothing is emulated.
  `providers/segmentation/mobile_sam.py` is the only module that imports ONNX Runtime.
- **Mask format.** Single-channel 8-bit PNG (lossless) with exactly the pixel size of the
  EXIF-oriented source image. Binary masks: `0` = excluded, `255` = selected, no other
  value allowed (validated for provider output and for uploads). Soft masks
  (`MaskKind.SOFT`, coverage 0..255) are a separate kind and are never mixed with binary
  masks. A mask is an asset of kind `mask`; table `masks` records source, run, parent
  revision, origin (`provider` / `user_edit`), selected pixel count, score and provenance.
- Migration 3: `segmentation_runs` (prompts, config, status, duration, provider and
  model), `masks`, `derivations` (how a derived asset was made).
- **Revisions**: the client posts the full edited mask; the server stores it as a new
  mask whose parent is the previous one. Earlier masks are never changed.
- **Transparent foreground**: `processing/compositing.apply_mask_as_alpha` copies the
  source RGB unchanged and uses the mask as alpha; the result is an `intermediate` asset
  with a `derivations` row.
- Frontend: `features/segmentation` (page, Konva canvas, pure `mask-editing` and
  `mask-image` modules), route `#/projects/<id>/assets/<asset id>/segment`. Brush strokes
  are recorded in image coordinates and replayed for undo/redo.
