# AGENTS.md — Snapshot Studio Monorepo

This document is the engineering constitution for coding agents (Codex, Claude Code, and others) and human contributors working in this repository. Read it before making changes. It applies across the monorepo. User instructions may override it; otherwise, do not silently change these rules.

## 1. Repository Context

This is an existing **pnpm monorepo** for Snapshot Studio. It already contains working applications and shared packages.

Existing applications/packages (preserve them):

- `apps/api` — existing Snapshot Studio API (Node.js; do not replace or rename)
- `apps/web` — existing Snapshot Studio web application (do not replace or rename)
- `packages/shared` — shared contracts for the existing api/web, including Zod schemas and inferred types
- `db/` — existing SQL/Flyway database migrations for the current application

A new image-processing product area is being added to the same monorepo:

- `apps/image-studio-web` — new frontend application for Image Reconstruction Studio
- `apps/image-studio-api` — new Python backend for image processing and AI capabilities

The new image studio is a separate application pair. It must not break, replace, or unnecessarily couple to the existing Snapshot Studio apps.

## 2. Mission of Image Studio

Build **Image Reconstruction Studio**, a local-first, non-destructive image analysis and reconstruction tool.

Planned capabilities, implemented incrementally:

- Import and manage image projects.
- Display images with accurate zoom/pan and image-coordinate geometry.
- Detect and extract text, including content, coordinates, polygon geometry, and confidence.
- Create and edit pixel-level text masks.
- Remove text and reconstruct underlying background patterns.
- Segment foreground/background.
- Estimate typography and preserve editable text metadata.
- Restore text as editable layers and export reproducible results.
- Optionally orchestrate vision-language models for analysis and review.
- Eventually support batch workflows.

Do not implement future milestones unless explicitly requested.

## 3. Monorepo Preservation Rules (Critical)

- Inspect the repository before every task. Do not assume the repository structure matches an imagined scaffold.
- Treat `apps/api`, `apps/web`, `packages/shared`, `db/`, and existing scripts/configuration as established, working code.
- Never rename, replace, rewrite, migrate, or refactor the existing apps as part of image-studio work unless the user explicitly asks.
- Do not change existing app behavior, route definitions, database schemas, snap formats, export behavior, authentication, workspace scripts, or dependencies without a clear need and explicit approval for material changes.
- Keep new Image Studio code within its own application folders by default.
- Do not reuse existing API endpoints, database tables, authentication flows, or business logic just because they exist. Reuse only after inspecting them and confirming compatibility.
- Changes to root workspace configuration (`package.json`, `pnpm-workspace.yaml`, lockfile, shared scripts, TS config, lint config) must be minimal, explained, and checked for impact on existing apps.
- Never run destructive existing-repo commands (such as database reset, volume removal, or broad cleanup) without explicit approval and a clear explanation.
- Do not create a second repository inside this monorepo.

## 4. Agreed Technology Stack

### Existing Snapshot Studio (preserve current stack)

Follow the current implementation and repository instructions for:

- Node.js 22 (use `nvm`; default shell Node may be older)
- pnpm workspaces
- `apps/api`, `apps/web`, `packages/shared`
- Existing TypeORM/Flyway/Postgres conventions
- Existing testing, lint, type-check, snap-generation, and build scripts

Do not modify existing stack versions or conventions unnecessarily.

### New Image Studio Frontend (`apps/image-studio-web`)

Preferred stack:

- React
- TypeScript (strict)
- Vite
- Tailwind CSS
- shadcn/ui as appropriate
- Konva / react-konva for canvas, layers, overlays, selection and image editing

Use the pnpm workspace and root tooling where compatible. The frontend must have a distinct package name, e.g. `@snapshot/image-studio-web`, and must not conflict with `@snapshot/web`.

### New Image Studio Backend (`apps/image-studio-api`)

Preferred stack:

- Python 3.11+
- FastAPI
- Pydantic for validated API/domain boundaries
- OpenCV
- Pillow

Python environment:

- Use a dedicated virtual environment inside the new backend app (e.g. `apps/image-studio-api/.venv`, gitignored).
- Keep Python dependencies isolated from Node dependencies.
- Provide reproducible Python dependency definitions and setup/run instructions.
- Do not install Python packages globally.
- CPU mode must be supported where feasible; GPU is optional.

### Image Studio Storage

Initially:

- SQLite for Image Studio project metadata and local state.
- Local filesystem for originals, derived images, masks, thumbnails, model assets, and exports.
- JSON for portable project metadata and processing records.

Image Studio must not alter the existing Snapshot Studio database or Flyway migrations by default. If an integration is later proposed, explain its impact and obtain approval.

### Testing

- Existing apps: follow existing tests and root `pnpm check` workflow.
- Image Studio frontend: Vitest; React Testing Library where useful.
- Image Studio backend: pytest.
- Add tests for behavior/contracts, not merely implementation details.

### Runtime

- Primary development target: Ubuntu Linux desktop.
- Local-first.
- No Docker for Image Studio's initial milestones.
- No paid API required for the core workflow.
- No automatic model-weight downloads without clear user consent and documented source/license/size.

## 5. Target Monorepo Structure

This is the target structure, not a requirement to create all folders at once. Create only folders needed by the current milestone. Preserve the existing repository layout.

```text
snapshot-studio/
├── AGENTS.md
├── CLAUDE.md                     # Existing, preserve; may reference this shared policy
├── README.md
├── package.json                  # Existing root; edit minimally
├── pnpm-workspace.yaml           # Existing root; edit minimally
├── apps/
│   ├── api/                     # EXISTING Snapshot Studio API — preserve
│   ├── web/                     # EXISTING Snapshot Studio Web — preserve
│   ├── image-studio-web/        # NEW React/TS/Vite application
│   │   ├── package.json         # @snapshot/image-studio-web
│   │   └── src/
│   │       ├── app/
│   │       ├── components/
│   │       ├── features/
│   │       ├── hooks/
│   │       ├── lib/
│   │       └── types/
│   │
│   └── image-studio-api/        # NEW Python/FastAPI application
│       ├── pyproject.toml
│       ├── README.md
│       ├── .venv/               # local, gitignored
│       └── app/
│           ├── main.py
│           ├── api/
│           ├── core/
│           ├── domain/
│           ├── schemas/
│           ├── services/
│           ├── repositories/
│           ├── storage/
│           ├── processing/
│           └── providers/
├── packages/
│   └── shared/                   # EXISTING contracts for current apps; preserve
├── db/                            # EXISTING SQL/Flyway for current app; preserve
├── scripts/                         # Existing scripts; preserve, add only when needed
└── data/                            # Runtime data; gitignored; do not commit user assets
```

### Image Studio frontend folder rules

- `src/app/`: application setup, route configuration, top-level providers.
- `src/components/ui/`: reusable UI primitives only.
- `src/components/layout/`: workspace shell, toolbars, panels.
- `src/features/<feature>/`: feature-specific UI, state, types, and tests.
- `src/hooks/`: shared hooks only.
- `src/lib/api/`: backend client and API transport.
- `src/lib/coordinates/`: coordinate transforms and canvas geometry.
- `src/lib/utils/`: small domain-neutral utilities.
- `src/types/`: shared frontend types only when not feature-local.

Create feature folders only when used; do not create empty scaffolding indiscriminately.

### Image Studio backend folder rules

- `api/`: HTTP routing and request/response wiring only.
- `core/`: config, logging, errors, app-wide primitives.
- `domain/`: domain concepts and rules, independent from FastAPI and provider SDKs.
- `schemas/`: validated boundary schemas and versioned data formats.
- `services/`: use cases and workflow orchestration.
- `repositories/`: persistence interfaces and query abstractions.
- `storage/`: SQLite and filesystem implementation.
- `processing/`: deterministic image algorithms, geometry, masks, reconstruction, rendering.
- `providers/`: adapters for replaceable OCR, segmentation, inpainting, font and VLM models.

## 6. Architecture Boundaries

Use a modular monolith for Image Studio. Do not introduce microservices.

Dependency direction:

- Image Studio UI -> feature logic -> frontend API client.
- Image Studio API routes -> services/use cases -> domain and repository abstractions.
- Repository implementations -> storage/database.
- Services orchestrate processing modules and provider interfaces.
- Provider adapters implement stable interfaces; provider-specific dependencies stay within provider modules.
- Domain code must not import FastAPI, React, provider SDKs, or infrastructure implementation details.

Rules:

- Do not put business logic in API route handlers.
- Do not put image-processing algorithms in UI components.
- Do not call OCR/segmentation/inpainting models directly from API routes.
- Use interfaces/protocols when implementations are replaceable or multiple providers are expected.
- Avoid interface layers for simple deterministic functions that do not need abstraction.
- Keep modules focused and avoid circular dependencies.
- Avoid giant files; split by responsibility when needed, not just to create many tiny files.

## 7. Naming Conventions

### General

- Use clear, descriptive names. Avoid unexplained abbreviations.
- Keep terminology consistent across APIs, schemas, documentation, and UI.
- Code, identifiers, filenames, comments, and technical docs should be in English.
- UI strings in Image Studio should be Vietnamese unless the user requests otherwise.

### Python

- `snake_case` for files, functions, variables, and module names.
- `PascalCase` for classes and types.
- `UPPER_SNAKE_CASE` for constants.
- Type hints for public and non-trivial functions.
- Explicit return types.
- Use `Protocol` or ABC only where a real provider/repository boundary needs it.

### TypeScript / React

- `PascalCase` for components and types.
- `camelCase` for variables, functions, hooks and properties.
- Hooks start with `use`.
- Feature folder names use `kebab-case`.
- Prefer named exports, except where framework/tool conventions require default exports.
- Avoid `any`. If unavoidable, isolate it, explain it, and narrow/validate it.

### Files

- React component files: `PascalCase.tsx`.
- Hooks: `use-something.ts`.
- Utilities: descriptive `kebab-case.ts`.
- Python modules: `snake_case.py`.
- Tests: `*.test.ts(x)` / `test_*.py`.

## 8. Image and Coordinate Rules (Mandatory)

- Original images are immutable. Never overwrite the source image.
- All derived assets are versioned or uniquely identified.
- Canonical geometry uses **original image pixel coordinates**.
- Never persist viewport, CSS, stage, or screen coordinates as source-image geometry.
- Every coordinate transform must be explicit and tested.
- Preserve original image width and height in project metadata.
- Use bbox convention `x`, `y`, `width`, `height`, origin top-left.
- Prefer half-open bounding boxes: left/top included, right/bottom excluded. Document conversions to/from library conventions.
- Use polygon geometry when bbox is insufficient.
- Normalized coordinates are derived from original image dimensions and documented.
- Image-to-canvas and canvas-to-image conversions must be tested across zoom/pan.
- Masks must align exactly with original dimensions unless a transformed asset explicitly records its transform.
- Do not resize silently. Record dimensions and transforms.
- Document color space, channel order, alpha, bit depth, and color-profile assumptions where relevant.

## 9. Data, Project, and Asset Rules

- Project metadata must be versioned.
- Every project and asset has a stable ID.
- Use relative asset references within project data where practical; avoid machine-specific paths in portable project metadata.
- Record provenance for derived assets: source asset, operation, parameters, provider/model, version, and timestamp where relevant.
- Keep originals, intermediate assets, masks, reconstructed backgrounds, previews, and exports distinct.
- Do not store large image blobs in SQLite unless justified.
- Validate file contents, not just extensions.
- Sanitize filenames and prevent path traversal.
- Use atomic writes for metadata when practical.
- Cleanup must be safe; never delete user assets as part of generic cleanup.
- Include schema version and a migration strategy for persisted project data.
- Keep JSON portable and readable.
- Image Studio's local data must remain separate from existing Snapshot Studio user data unless integration is explicitly approved.

## 10. API Rules (Image Studio)

- Prefix API routes with `/api/v1`.
- Use REST-style resources and HTTP methods.
- Validate request/response boundaries with Pydantic.
- Keep routes thin; orchestration belongs in services.
- Return consistent errors with actionable messages.
- Never expose stack traces, secrets, or unnecessary filesystem details.
- Validate upload size and supported image formats.
- Use background jobs for expensive processing where appropriate; avoid blocking long requests without an explicit reason.
- Keep frontend/API contracts documented. Do not create duplicate or divergent types unnecessarily.
- Image Studio API is separate from the existing Node API. Do not add image processing routes to `apps/api` unless explicitly requested.

## 11. Frontend Rules (Image Studio)

- Keep UI state separate from domain data and API response data.
- Persist canvas geometry in original image coordinates; zoom/pan is presentation state.
- Interactions must work at different zoom levels.
- Avoid unnecessary global state. Use local state until shared state is genuinely needed.
- Do not put all application state into one store.
- Components must be accessible: labels, keyboard behavior, focus, and contrast.
- Use consistent design tokens and reusable components.
- Prefer typed functional components.
- Handle loading, empty, error, and success states.
- Avoid animations that impede precise image inspection or editing.

## 12. Image Processing Rules

- Prefer deterministic methods for geometry, pixel operations, masks, color sampling, coordinate transforms, and text rendering.
- AI models are optional and replaceable.
- Use AI/VLMs for semantic understanding, ambiguity, suggestions, complex reconstruction, and supplemental review.
- Processing operations must be composable and testable.
- Processing functions should not unexpectedly mutate their inputs.
- Return explicit result objects and metadata; do not hide warnings.
- Preview operations before applying when practical.
- Preserve operation parameters and provenance for reproducibility.
- Probabilistic operations must record model/version/parameters and be identified as estimates.
- Support CPU fallback when feasible; document optional GPU requirements.
- Never automatically download model weights without documenting source, license, size, and obtaining user consent.

## 13. Typography Metadata Rules

Separate observed, inferred, and user-confirmed values.

For typography properties (font family, size, weight, color, outline, shadow, letter spacing, line height, alignment, rotation, opacity):

- Store the value.
- Store provenance (`observed`, `estimated`, `user_confirmed`, `user_modified`).
- Store confidence where meaningful.
- Preserve initial estimates separately from user changes.
- Do not claim exact font identification from raster pixels unless verified.

## 14. Provider and AI Rules

- Provider contracts must be independent of model implementation.
- Provider/model selection must be configurable.
- API keys must be stored in environment variables or secure local settings; never commit them.
- Do not log secrets.
- Validate model outputs against schemas.
- Treat AI outputs as untrusted data.
- Never execute model-generated code, shell commands, or arbitrary paths.
- Use deterministic fallback methods where possible.
- Record provider/model/version, parameters, elapsed time, and failures for processing jobs.
- AI must never overwrite original assets.
- Core functionality must not require a cloud AI API.

## 15. Error Handling and Logging

- Fail clearly and early on invalid inputs.
- Catch exceptions at appropriate boundaries.
- Do not silently swallow exceptions.
- Use structured logs where useful.
- Avoid logging secrets or raw user image contents unnecessarily.
- Give actionable UI errors; technical diagnostics belong in local logs.
- Distinguish validation, processing, provider, and unexpected errors.

## 16. Dependencies and Environment

- Keep dependencies lean.
- Use the existing pnpm workspace and lockfile conventions for Node packages.
- Do not create a nested pnpm workspace.
- Do not change pnpm version or Node version for the existing repository.
- Use a dedicated Python virtual environment for Image Studio backend.
- Keep reproducible Python dependency definitions.
- Do not install packages globally.
- Keep secrets in local `.env`; commit only `.env.example`.
- Avoid changing system packages/configuration without approval.
- Do not add Docker, Kubernetes, cloud infrastructure, CI services, or additional databases unless a milestone requires it and the user approves.

## 17. Root Workspace and Script Rules

- Inspect root `package.json`, `pnpm-workspace.yaml`, and existing scripts before modifying them.
- Add Image Studio workspace entries/scripts with the smallest required diff.
- Preserve all existing scripts and their semantics.
- Do not weaken or bypass `pnpm check`.
- New package names must be unique and consistent, preferably:
  - `@snapshot/image-studio-web`
- Python backend is not a pnpm package unless there is a specific tooling need; use documented Python commands/scripts for it.
- Root scripts may provide convenience commands for the new frontend/backend, but must not break current workflows.
- After root workspace edits, verify existing `pnpm install`/workspace resolution and the established `pnpm check` where feasible.
- Never edit the lockfile manually.

## 18. Documentation

Maintain:

- Root `README.md`: existing Snapshot Studio setup and usage; update only when adding top-level instructions that benefit the whole repository.
- Image Studio README: app-specific setup, environment, run, test, model setup, troubleshooting.
- `docs/architecture.md`: architecture, boundaries, flow, material decisions.
- `docs/milestones.md`: scope and implementation status.
- `docs/decisions/`: short ADR-style records for material decisions.
- Schema documentation/examples when persisted data or API contracts change.

Documentation must reflect actual implemented behavior. Do not describe planned features as implemented.

## 19. Git and Safety

- Do not delete, overwrite, or mass-format unrelated files.
- Do not rewrite Git history.
- Never commit secrets, user images, derived images, masks, local databases, caches, model weights, or generated runtime assets.
- Keep ignore rules targeted; do not broadly ignore files needed by existing apps.
- Do not create commits unless explicitly asked.
- Before destructive operations, explain impact and request approval.
- Avoid broad cleanup commands that could remove existing Snapshot Studio data.

## 20. Testing and Quality Gates

Existing applications:

- Follow the repository's existing test, lint, typecheck, build, and snap validation workflow.
- The existing root `pnpm check` must remain valid.

Image Studio frontend:

- Run relevant Vitest tests.
- Run lint/typecheck/build commands that exist for the new app.

Image Studio backend:

- Run pytest for relevant unit/integration tests.
- Test pure functions, schemas, processing geometry, masks, asset persistence, and service boundaries.

Quality:

- Add/update tests with each milestone.
- Run the relevant checks.
- Verify app startup/build when required.
- Report exact commands and real results.
- If a check cannot be run, explain the reason.

## 21. Milestone Execution Protocol

For every requested milestone:

1. Inspect repository state and relevant files before edits.
2. Check this constitution and the existing `CLAUDE.md`/README guidance.
3. Confirm milestone boundaries and dependencies.
4. Provide a short plan before implementation.
5. Implement only the requested scope.
6. Avoid changing existing Snapshot Studio apps unless required and approved.
7. Add/update tests.
8. Run relevant tests, lint, typecheck, build, or startup checks.
9. Update documentation for actual changes.
10. Report summary, files, commands, checks, limitations, and one next step.

Do not continue to the next milestone automatically.

## 22. Agent Response Format

At the end of each task, report concisely:

1. Summary
2. Files created/modified
3. Existing-app impact (explicitly state if `apps/api`, `apps/web`, `packages/shared`, or `db/` were untouched)
4. Commands executed
5. Tests/checks and actual outcomes
6. Known limitations or blockers
7. One suggested next step

Keep technical explanations concise. Do not claim successful results without evidence.

## 23. Change Policy

If a request conflicts with this document:

1. Briefly identify the conflict.
2. Recommend the smallest necessary change.
3. Ask for confirmation if it materially affects architecture, dependencies, existing app behavior, data format, or project scope.

This constitution can evolve through focused edits. Do not rewrite it wholesale without explaining why.

## 24. Initial Image Studio Milestone

Initial milestone is **M0 only**.

M0 should:

- Inspect the actual repository, workspace, Node/pnpm versions, and existing scripts.
- Confirm the proposed new app locations fit the workspace.
- Add the minimum setup needed for the new frontend and Python backend.
- Add only the required root workspace/script/config changes.
- Create minimal runnable frontend/backend.
- Establish lint/test tooling appropriate to the new apps.
- Verify startup and tests.
- Update docs.

M0 must not implement:

- Image upload workflow beyond a minimal placeholder if needed to verify app startup.
- OCR.
- Segmentation.
- Text masking.
- Inpainting or background reconstruction.
- Typography extraction.
- AI/VLM orchestration.
- Batch processing.

Do not modify the existing `apps/api`, `apps/web`, `packages/shared`, or `db/` behavior as part of M0.
