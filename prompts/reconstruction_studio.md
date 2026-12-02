# Image Reconstruction Studio — Milestone Prompts

## Objective

Build an independent Image Reconstruction Studio inside the existing
Snapshot Studio monorepo.

The studio must support:

- Image background segmentation.
- OCR and text region detection.
- Precise text mask extraction.
- Text removal and background pattern reconstruction.
- Text coordinate preservation.
- Typography and visual style estimation.
- Editable layers and text reconstruction.
- Image composition and export.
- Optional AI-assisted analysis.
- Batch processing.

## Shared Execution Rules

These rules apply to every milestone.

1. Read AGENTS.md and CLAUDE.md before implementation.
2. Inspect the actual repository before making changes.
3. Follow existing repository conventions where applicable.
4. Implement only the requested milestone.
5. Do not automatically proceed to the next milestone.
6. Do not modify unrelated source code.
7. Preserve existing Snapshot Studio applications.
8. Prefer simple, maintainable, and testable solutions.
9. Avoid unnecessary dependencies and abstractions.
10. Never claim tests passed unless they were executed successfully.

## Application Boundaries

New applications:

- apps/image-studio-web
- apps/image-studio-api

Frontend workspace package:

- @snapshot/image-studio-web

Existing applications and infrastructure to preserve:

- apps/web
- apps/api
- packages/shared
- db

Do not modify existing application behavior, database schemas,
authentication, routes, or export workflows without explicit approval.

Image Studio must remain independent by default.

## Technology Stack

Frontend:

- React
- TypeScript (strict mode)
- Vite
- Tailwind CSS
- shadcn/ui
- Konva / react-konva
- Vitest

Backend:

- Python 3.11+
- FastAPI
- Pydantic
- SQLite
- OpenCV
- Pillow
- pytest

Environment:

- Ubuntu / Linux
- Existing pnpm monorepo
- Dedicated Python virtual environment
- Local filesystem storage
- Local-first processing

Do not introduce Docker, Redis, distributed queues, external databases,
or paid AI dependencies unless explicitly approved.

Install dependencies only when required by the current milestone.

## Language Convention

- Source code: English.
- Identifiers and filenames: English.
- Technical documentation: English.
- User-facing interface: Vietnamese.

## Image Processing Principles

- Original images must remain immutable.
- Use original-image pixel coordinates.
- Coordinate origin is the top-left corner.
- Bounding box format: x, y, width, height.
- Never persist viewport or screen coordinates.
- Masks must match original image dimensions.
- Preserve processing history and provenance.
- Store processing outputs as separate derived assets.
- Never silently overwrite previous results.
- AI-generated estimates must not be treated as verified facts.

## Model and Dependency Policy

Before introducing an AI or image-processing model, evaluate:

- Official source.
- License.
- Model weight size.
- Installation requirements.
- CPU compatibility.
- GPU and VRAM requirements.
- Expected inference performance.
- Maintenance status.

Request approval before downloading large model weights or introducing
external services.

Core functionality must not depend on paid cloud AI services.

## Milestone Completion Report

At the end of every milestone, provide:

1. Implementation summary.
2. Files created.
3. Files modified.
4. Architecture decisions.
5. Dependencies introduced.
6. Impact on existing applications.
7. Commands executed.
8. Actual test and verification results.
9. Known limitations.
10. Recommended next step.

Stop after completing the requested milestone.