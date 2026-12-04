# Image Studio milestones

| Milestone                                     | Status      |
| --------------------------------------------- | ----------- |
| [M0 — Foundation](../prompts/M0.md)           | Implemented |
| [M1 — Workspace and assets](../prompts/M1.md) | Implemented |
| M2 and later                                  | Not started |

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
