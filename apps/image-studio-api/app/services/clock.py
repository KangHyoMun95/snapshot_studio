import uuid
from datetime import UTC, datetime


def utc_now() -> str:
    """UTC timestamp in ISO 8601 with millisecond precision, e.g. 2026-12-04T02:57:53.123Z."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_id() -> str:
    """Stable opaque identifier: 32 lowercase hex characters."""
    return uuid.uuid4().hex
