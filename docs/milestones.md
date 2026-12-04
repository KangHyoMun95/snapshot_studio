# Image Studio milestones

| Milestone                                     | Status      |
| --------------------------------------------- | ----------- |
| [M0 — Foundation](../prompts/M0.md)           | Implemented |
| [M1 — Workspace and assets](../prompts/M1.md) | Implemented |
| [M2 — OCR](../prompts/M2.md)                  | Implemented |
| [M3 — Segmentation](../prompts/M3.md)         | Implemented |
| [M4 — Text masks](../prompts/M4.md)           | Implemented |
| [M5 — Text removal](../prompts/M5.md)         | Implemented |
| [M6 — Typography](../prompts/M6.md)           | Implemented |
| M7 and later                                  | Not started |

**M0** provides the workspace shell, health endpoint, environment
configuration, and smoke tests.

**M1** adds projects and original image assets: a dedicated SQLite database,
filesystem storage, validated PNG/JPEG/WebP upload, the project and asset REST
API, and the project list, project detail, gallery, preview and metadata UI.
Only the `original` asset kind is ingested; the other kinds (`intermediate`,
`mask`, `reconstruction`, `preview`, `export`) exist in the schema for later
milestones. See [ADR 0002](decisions/0002-projects-and-asset-storage.md).

**M2** adds OCR behind a replaceable provider (PaddleOCR, CPU), persisted OCR
runs and text regions with raw results kept apart from user corrections, the
OCR API, and a Konva review screen (zoom, pan, fit, polygon and box overlays,
text and geometry correction, run selection). See
[ADR 0003](decisions/0003-ocr-provider.md) for the provider evaluation and its
limitations, notably limited Vietnamese diacritic accuracy.

**M3** adds prompt-based segmentation (MobileSAM on ONNX Runtime, CPU) behind a
replaceable provider with declared capabilities, binary masks stored losslessly as
assets with revisions, a transparent-foreground derivation, and a segmentation screen
(box/point prompts, mask overlay and opacity, transparent preview, before/after, brush
add/subtract, undo/redo). See [ADR 0004](decisions/0004-segmentation-provider.md) for
the evaluation and limitations.

**M4** adds text pixel masks: OpenCV extraction inside OCR regions (or custom boxes,
polygons and rotated boxes), configurable morphology, binary masks kept apart from soft
blending masks, a revision lineage (generated mask, refinements, manual edits), explicit
mask combination, and a text mask editor (region selection, overlay / mask-only /
source-vs-mask views, pixel-level zoom, brush, undo/redo, reset to the generated mask).
See [ADR 0005](decisions/0005-text-mask-extraction.md) for the method evaluation and its
limitations. Text is not removed yet (M5).

**M5** adds text removal and background reconstruction: a replaceable provider (OpenCV
Telea / Navier-Stokes / ShiftMap / FSR and LaMa on ONNX Runtime), a provider-independent
pipeline that grows the mask, crops a processing region and composites so pixels outside
the mask stay identical to the source, asynchronous runs with full provenance, a compare
endpoint, and a removal screen with before/after and split views. See
[ADR 0006](decisions/0006-reconstruction-providers.md): no method wins on every background,
results are estimates, and ShiftMap and LaMa are slow on large regions.

**M6** adds typography and visual style analysis: local font discovery with metadata and
license text (nothing is downloaded), measurement of rotation, colours, outline, shadow,
lines and baselines from an M4 text mask, a ranked list of font candidates, estimates kept
apart from user overrides with per-property status, confidence and evidence, and an
inspector with source / rendered comparison. See
[ADR 0007](decisions/0007-typography-analysis.md): fonts are ranked by shape similarity
among installed fonts, not identified.
