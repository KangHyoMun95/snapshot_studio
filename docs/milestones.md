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
