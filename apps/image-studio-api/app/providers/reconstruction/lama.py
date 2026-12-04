"""LaMa inpainting (ONNX Runtime, CPU).

Weights: https://huggingface.co/Carve/LaMa-ONNX (hub tag and model card: Apache-2.0), an
ONNX port of ``big-lama`` from https://github.com/advimman/lama. The file is downloaded on
first use into the models directory and verified against a pinned size and SHA-256.
``onnxruntime`` is an optional dependency (``pip install -e .[sam]``, shared with the
segmentation engine); this is the only module of the reconstruction package that imports
it.

The exported network has a fixed 512 x 512 input. A crop larger than that is scaled down
to fit (so large regions are reconstructed at reduced detail), a smaller crop is padded by
replicating its edges and used at full resolution. Input is RGB float 0..1, output is RGB
float 0..255.
"""

import hashlib
import logging
import os
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from app.processing.geometry import BoundingBox
from app.providers.reconstruction.base import (
    ProviderFailedError,
    ProviderOutputError,
    ProviderUnavailableError,
    ReconstructionConfig,
    ReconstructionOutput,
)

logger = logging.getLogger(__name__)

NAME = "lama"
METHODS = ("lama",)
MODEL_ID = "Carve/LaMa-ONNX@c3c0c9e4 lama_fp32.onnx (big-lama, 512x512)"
_REVISION = "c3c0c9e468934d62e79c329e35d82dd09ff8c444"
_BASE_URL = f"https://huggingface.co/Carve/LaMa-ONNX/resolve/{_REVISION}"
SIZE = 512


@dataclass(frozen=True)
class ModelFile:
    name: str
    size: int
    sha256: str


MODEL = ModelFile(
    "lama_fp32.onnx",
    208_044_816,
    "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
)


def model_directory(models_dir: Path) -> Path:
    return models_dir / "lama"


def provider_status(models_dir: Path) -> tuple[bool, bool, str | None]:
    """``(installed, ready, detail)`` without loading the model."""
    try:
        import onnxruntime  # noqa: F401
    except ImportError:
        return False, False, "onnxruntime is not installed (pip install -e '.[sam]')"
    if not (model_directory(models_dir) / MODEL.name).is_file():
        return True, False, "The model file (about 208 MB) is downloaded on first use"
    return True, True, None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ensure_model_file(directory: Path, model: ModelFile) -> Path:
    """Return the local path of ``model``, downloading and verifying it if needed."""
    target = directory / model.name
    if target.is_file() and target.stat().st_size == model.size and _sha256(target) == model.sha256:
        return target
    directory.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(dir=directory, suffix=".part")
    temporary = Path(temporary_name)
    try:
        logger.info("Downloading %s (%d bytes) from %s", model.name, model.size, _BASE_URL)
        with os.fdopen(descriptor, "wb") as handle, urllib.request.urlopen(
            f"{_BASE_URL}/{model.name}", timeout=60
        ) as response:
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                handle.write(chunk)
        if temporary.stat().st_size != model.size or _sha256(temporary) != model.sha256:
            raise ProviderUnavailableError(
                f"Downloaded {model.name} does not match the pinned size/SHA-256"
            )
        temporary.replace(target)
    except (urllib.error.URLError, OSError, TimeoutError) as error:
        raise ProviderUnavailableError(
            f"Could not download {model.name}; check the network connection"
        ) from error
    finally:
        temporary.unlink(missing_ok=True)
    return target


def fit_to_network(
    image: np.ndarray, mask: np.ndarray
) -> tuple[np.ndarray, np.ndarray, float, tuple[int, int]]:
    """Scale (only down) and pad a crop to ``SIZE x SIZE``.

    Returns the padded image and mask, the scale applied and the (height, width) of the
    scaled content inside the padded array.
    """
    height, width = mask.shape
    scale = min(1.0, SIZE / max(height, width))
    if scale < 1.0:
        new_w, new_h = max(1, round(width * scale)), max(1, round(height * scale))
        image = cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_AREA)
        mask = cv2.resize(mask, (new_w, new_h), interpolation=cv2.INTER_AREA)
        mask = np.where(mask > 0, 255, 0).astype(np.uint8)  # keep any partly covered pixel
    h, w = mask.shape
    pad_bottom, pad_right = SIZE - h, SIZE - w
    padded_image = cv2.copyMakeBorder(image, 0, pad_bottom, 0, pad_right, cv2.BORDER_REPLICATE)
    padded_mask = cv2.copyMakeBorder(mask, 0, pad_bottom, 0, pad_right, cv2.BORDER_CONSTANT, value=0)
    return padded_image, padded_mask, scale, (h, w)


class LamaProvider:
    name = NAME
    methods = METHODS
    model_id = MODEL_ID

    def __init__(self, models_dir: Path) -> None:
        self._models_dir = models_dir
        self._session: Any = None

    def _load(self) -> Any:
        if self._session is None:
            try:
                import onnxruntime as ort
            except ImportError as error:
                raise ProviderUnavailableError(
                    "onnxruntime is not installed (pip install -e '.[sam]')"
                ) from error
            path = ensure_model_file(model_directory(self._models_dir), MODEL)
            try:
                options = ort.SessionOptions()
                options.log_severity_level = 3
                self._session = ort.InferenceSession(
                    str(path), options, providers=["CPUExecutionProvider"]
                )
            except Exception as error:  # onnxruntime raises several unrelated types
                raise ProviderUnavailableError(f"Could not load the LaMa model: {error}") from error
        return self._session

    def reconstruct(
        self,
        image: np.ndarray,
        mask: np.ndarray,
        region: BoundingBox,
        config: ReconstructionConfig,
    ) -> ReconstructionOutput:
        session = self._load()
        started = time.perf_counter()
        height, width = mask.shape
        padded_image, padded_mask, scale, (content_h, content_w) = fit_to_network(image, mask)
        hole = padded_mask > 0
        network_image = padded_image.astype(np.float32) / 255.0
        network_image[hole] = 0.0  # the network must not see the pixels being replaced
        tensor = np.ascontiguousarray(network_image.transpose(2, 0, 1)[None])
        mask_tensor = (hole.astype(np.float32))[None, None]
        try:
            output = session.run(None, {"image": tensor, "mask": mask_tensor})[0]
        except Exception as error:
            raise ProviderFailedError(f"LaMa inference failed: {error}") from error
        if output.shape != (1, 3, SIZE, SIZE):
            raise ProviderOutputError(f"Unexpected LaMa output shape {output.shape}")
        result = np.clip(output[0].transpose(1, 2, 0)[:content_h, :content_w], 0, 255)
        result = np.rint(result).astype(np.uint8)
        if (content_h, content_w) != (height, width):
            result = cv2.resize(result, (width, height), interpolation=cv2.INTER_CUBIC)
        return ReconstructionOutput(
            image=result,
            model_id=MODEL_ID,
            metadata={"library": "onnxruntime", "model": "big-lama fp32", "input_size": SIZE},
            diagnostics={
                "masked_pixels": int((mask > 0).sum()),
                "scale": round(scale, 4),
                "downscaled": scale < 1.0,
                "inference_ms": round((time.perf_counter() - started) * 1000),
            },
        )


def create_provider(models_dir: Path) -> LamaProvider:
    return LamaProvider(models_dir)
