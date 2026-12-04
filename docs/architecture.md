# Image Studio architecture

Image Studio has two local entry points. The React workspace shell in
`apps/image-studio-web` uses its HTTP client to call `GET /api/v1/health`.
The FastAPI app in `apps/image-studio-api` validates environment settings at
startup and defines the versioned HTTP contract with Pydantic.

The frontend belongs to the existing pnpm workspace. The backend installs
into its own Python virtual environment. Both bind to loopback during local
development. See the [M0 integration decision](decisions/0001-image-studio-foundation.md)
and the [development guide](../apps/image-studio-web/README.md).
