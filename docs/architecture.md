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

## Text masks (M4)

- `processing/text_mask.py` (OpenCV + NumPy, no model) extracts the text pixels of one
  region. The region is a polygon (OCR region with its user correction applied, or a
  custom box / polygon / rotated box). The polygon is rasterized on a crop around it
  (exact centre-in-polygon rule; axis-aligned boxes are exact, slanted edges use 8x
  supersampling), optionally padded, processed, and the result pasted back at the crop
  offset, so the mask always has the full size of the EXIF-oriented image.
- Methods: `local_contrast` (default; background = median-filtered crop, colour distance in
  Lab, Otsu threshold), `color_distance` (one background colour from the region border),
  `adaptive_threshold` (grey level). Parameters (`ExtractionParams`) and measured values
  (threshold, background colour, warnings) are stored with every mask.
- Refinement (`RefineParams`): open, close, erode, dilate, component filter, hole
  filling, all confined to the region, then edge expansion which may leave it.
- **Binary vs soft.** Extraction and refinement only produce binary masks (0/255).
  `soften` makes a _separate_ soft mask (`MaskKind.SOFT`, Gaussian blur) whose parent is
  the binary one; soft masks cannot be revised, refined or combined.
- Migration 4: `text_masks` extends a `masks` row with the root of its lineage, the OCR
  region id, the operation (`generate`, `refine`, `edit`, `combine`, `soften`), method,
  parameters, the region polygon actually used and provider metadata. The root mask is the
  _generated_ mask and is never modified; refinements and manual edits are new revisions
  pointing at the mask they were made from. Text masks are excluded from the M3 mask list
  and cannot be revised through the M3 endpoint (409 `mask_is_text_mask`).
- Generation is synchronous (milliseconds per region, no model download).

| Method and path (under `/api/v1/projects/{id}`) | Purpose                                 |
| ----------------------------------------------- | --------------------------------------- |
| `POST /assets/{asset_id}/text-masks`            | generate a mask for a region            |
| `GET /assets/{asset_id}/text-masks`             | list all text masks (all revisions)     |
| `POST /assets/{asset_id}/text-masks/combine`    | union / intersection of chosen masks    |
| `GET /text-masks/{mask_id}`                     | retrieve (pixels at `content_url`)      |
| `GET /text-masks/{mask_id}/revisions`           | the whole lineage, generated mask first |
| `POST /text-masks/{mask_id}/revisions`          | save hand-edited pixels (PNG, 0/255)    |
| `POST /text-masks/{mask_id}/refine`             | morphology, stored as a new revision    |
| `POST /text-masks/{mask_id}/soft-mask`          | separate soft blending mask             |

- Frontend: `features/textmask` (page, Konva canvas, pure `text-mask-view` helpers),
  route `#/projects/<id>/assets/<asset id>/text-mask`. It reuses `mask-editing`,
  `mask-image`, `mask-io`, the shared canvas helpers and `view-transform` from M3.

## Text removal and reconstruction (M5)

- `providers/reconstruction/base.py` defines `ReconstructionProvider.reconstruct(image,
mask, region, config)`: it receives a _crop_ (processing region) and the crop's mask, and
  returns the filled crop plus metadata and diagnostics. Providers: `opencv_inpaint.py`
  (Telea, Navier-Stokes, ShiftMap, FSR fast) and `lama.py` (the only module importing
  ONNX Runtime for this feature). `registry.py` maps provider names to lazily created,
  serialized holders; `GET /reconstruction/providers` reports methods and readiness.
- `processing/reconstruction.py` (pure NumPy / OpenCV): `expand_mask`, `processing_region`,
  `composite` (pixels outside the grown mask are copied from the source unchanged) and
  `union_masks`. The service validates masks (same image, same size, binary, not empty),
  runs the provider, validates its output, composites, keeps the source alpha and stores a
  PNG asset of kind `reconstruction`.
- Migration 5: `reconstruction_runs` (source, mask revision ids, provider, method, model,
  config, status, effective region, filled pixels, output asset, duration, diagnostics, a
  `group_id` shared by runs started together for comparison). Same async lifecycle as OCR
  and segmentation runs.

| Method and path (under `/api/v1`)                                   | Purpose                           |
| ------------------------------------------------------------------- | --------------------------------- |
| `GET /reconstruction/providers`                                     | providers, methods, readiness     |
| `POST /projects/{id}/assets/{asset_id}/reconstruction-runs`         | start one removal (202)           |
| `POST /projects/{id}/assets/{asset_id}/reconstruction-runs/compare` | one run per configuration (202)   |
| `GET /projects/{id}/assets/{asset_id}/reconstruction-runs`          | history, newest first             |
| `GET /projects/{id}/reconstruction-runs/{run_id}`                   | status; `result_url` is the image |

- Frontend: `features/reconstruction` (page, Konva `CompareCanvas` with split / before /
  after, pixel-level zoom and the processing-region outline), route
  `#/projects/<id>/assets/<asset id>/reconstruct`. Removal needs an explicit confirmation
  step; the user picks which finished run to view.

## Typography analysis (M6)

- `processing/fonts.py` discovers local fonts and reads their metadata (family, style,
  weight, italic, license text and URL, character coverage) with a small sfnt parser;
  `services/font_catalog.py` caches the scan (system directories, `IMAGE_STUDIO_FONT_DIRS`,
  uploaded fonts in `<data_dir>/fonts`) and handles uploads and removal. Fonts are never
  downloaded and are referred to by an opaque id, never by path.
- `processing/typography.py` measures rotation, colours, outline, shadow, lines, baselines and
  alignment; `processing/font_matching.py` ranks fonts (replaceable comparison strategies);
  `processing/text_rendering.py` draws text with Pillow for matching and for the comparison
  image.
- Migration 6: `typography_analyses` (source asset, text region, mask revision, text,
  analysis version, config, `properties_json` with status / confidence / evidence per
  property, candidates, observations, provider metadata, `overrides_json`, `confirmed_at`,
  run lifecycle) and `user_fonts` (license note of uploaded fonts). Analyses are
  asynchronous like OCR runs and never overwritten; the estimate and the user's overrides are
  stored apart.

| Method and path (under `/api/v1`)                           | Purpose                                    |
| ----------------------------------------------------------- | ------------------------------------------ |
| `GET /fonts`, `POST /fonts/rescan`                          | list local fonts (filter `family`, `text`) |
| `POST /fonts`, `DELETE /fonts/{id}`                         | upload (multipart) / remove a user font    |
| `GET /fonts/{id}/preview`                                   | PNG preview                                |
| `POST /projects/{id}/assets/{asset_id}/typography-analyses` | start an analysis (202)                    |
| `GET /projects/{id}/assets/{asset_id}/typography-analyses`  | list, newest first                         |
| `GET /projects/{id}/typography-analyses/{aid}`              | estimate, effective values, candidates     |
| `PATCH /projects/{id}/typography-analyses/{aid}/overrides`  | set / clear user values                    |
| `PUT /projects/{id}/typography-analyses/{aid}/confirmation` | mark the typography as reviewed            |
| `GET /projects/{id}/typography-analyses/{aid}/render`       | effective typography as a PNG of the crop  |

- Frontend: `features/typography` (inspector page, `CropCompare`), route
  `#/projects/<id>/assets/<asset id>/typography`: candidate list with previews and scores,
  controls for colour, size, weight, style, spacing, line height, alignment, rotation, outline
  and shadow, status badges, source / rendered comparison and explicit confirmation.
