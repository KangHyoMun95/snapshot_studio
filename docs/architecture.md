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
providers/      replaceable OCR provider contract and the PaddleOCR adapter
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
