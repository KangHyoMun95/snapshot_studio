from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter(prefix="/api/v1")


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: Literal["image-studio-api"]


@router.get("/health")
def health() -> HealthResponse:
    return HealthResponse(status="ok", service="image-studio-api")
