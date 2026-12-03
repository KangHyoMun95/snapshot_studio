# 0001. Image Studio app boundaries

Image Studio shares repository tooling with Snapshot Studio and runs as a
separate application pair. The frontend uses port 5173 and the API uses
port 8000 during development to avoid the existing ports 3000 and 3001.

The browser probes the Pydantic-backed health endpoint directly so that the
status reflects actual cross-origin connectivity. The API allows the two
loopback frontend origins by default in development. Production defaults to
an empty allowlist and accepts explicitly configured origins.
