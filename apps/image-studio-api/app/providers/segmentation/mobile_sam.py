"""MobileSAM adapter (ONNX Runtime, CPU).

Weights: https://huggingface.co/Acly/MobileSAM (model card license: MIT), exported from
MobileSAM (https://github.com/ChaoningZhang/MobileSAM). Files are downloaded on first
use into the models directory and verified against pinned SHA-256 digests.
``onnxruntime`` is an optional dependency (``pip install -e .[sam]``); this is the only
module that imports it.
"""

import hashlib
import logging
import os
import tempfile
import urllib.error
import urllib.request
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from app.domain.segmentation import Prompts
from app.providers.segmentation.base import (
    ProviderCapabilities,
    ProviderFailedError,
    ProviderOutputError,
    ProviderUnavailableError,
    SegmentationConfig,
    SegmentationOutput,
    as_binary_mask,
)
from app.providers.segmentation.holder import ProviderStatus

logger = logging.getLogger(__name__)

NAME = "mobile-sam"
MODEL_ID = "Acly/MobileSAM@0d3b4033 (image encoder + single-mask decoder, ONNX)"
_REVISION = "0d3b403339b4674a82493d5e97964dd78089ddc8"
_BASE_URL = f"https://huggingface.co/Acly/MobileSAM/resolve/{_REVISION}"
_INPUT_SIZE = 1024  # SAM resizes the longest image side to this
_MAX_POINTS = 16
_EMBEDDING_CACHE_SIZE = 2

CAPABILITIES = ProviderCapabilities(
    supports_point_prompts=True,
    supports_box_prompt=True,
    supports_soft_mask=False,
    requires_prompt=True,  # the decoder is prompt driven; there is no automatic mode
    max_points=_MAX_POINTS,
)


@dataclass(frozen=True)
class ModelFile:
    name: str
    size: int
    sha256: str


ENCODER = ModelFile(
    "mobile_sam_image_encoder.onnx",
    28_157_093,
    "580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749",
)
DECODER = ModelFile(
    "sam_mask_decoder_single.onnx",
    16_501_323,
    "93915fc7c993ab9d59ab8c9ccd3bce37f7509c81ab4150a74abd4d2abbd8570d",
)


def model_directory(models_dir: Path) -> Path:
    return models_dir / "mobile-sam"


def provider_status(models_dir: Path) -> ProviderStatus:
    try:
        import onnxruntime  # noqa: F401
    except ImportError:
        return ProviderStatus(
            installed=False,
            ready=False,
            detail="onnxruntime is not installed (pip install -e '.[sam]')",
        )
    directory = model_directory(models_dir)
    missing = [f.name for f in (ENCODER, DECODER) if not (directory / f.name).is_file()]
    if missing:
        return ProviderStatus(
            installed=True,
            ready=False,
            detail="Model files (about 45 MB) are downloaded on first use",
        )
    return ProviderStatus(installed=True, ready=True)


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


class MobileSamProvider:
    name = NAME
    capabilities = CAPABILITIES
    model_id = MODEL_ID

    def __init__(self, models_dir: Path) -> None:
        try:
            import onnxruntime
        except ImportError as error:
            raise ProviderUnavailableError(
                "onnxruntime is not installed. Run: pip install -e '.[sam]' in apps/image-studio-api"
            ) from error
        directory = model_directory(models_dir)
        options = onnxruntime.SessionOptions()
        options.log_severity_level = 3
        self._encoder = onnxruntime.InferenceSession(
            str(ensure_model_file(directory, ENCODER)),
            options,
            providers=["CPUExecutionProvider"],
        )
        self._decoder = onnxruntime.InferenceSession(
            str(ensure_model_file(directory, DECODER)),
            options,
            providers=["CPUExecutionProvider"],
        )
        self._embeddings: OrderedDict[str, Any] = OrderedDict()

    def _embedding(self, image: Image.Image, image_key: str | None) -> Any:
        if image_key is not None and image_key in self._embeddings:
            self._embeddings.move_to_end(image_key)
            return self._embeddings[image_key]
        width, height = image.size
        scale = _INPUT_SIZE / max(width, height)
        resized = image.resize(
            (int(width * scale + 0.5), int(height * scale + 0.5)), Image.Resampling.BILINEAR
        )
        array = np.asarray(resized, dtype=np.float32)  # H x W x 3, RGB, 0..255; the
        # exported encoder normalizes and pads internally.
        embedding = self._encoder.run(None, {"input_image": array})[0]
        if image_key is not None:
            self._embeddings[image_key] = embedding
            while len(self._embeddings) > _EMBEDDING_CACHE_SIZE:
                self._embeddings.popitem(last=False)
        return embedding

    def segment(
        self,
        image: Image.Image,
        prompts: Prompts,
        config: SegmentationConfig,
        image_key: str | None = None,
    ) -> SegmentationOutput:
        if prompts.is_empty:
            raise ProviderFailedError("MobileSAM needs at least one point or a box")
        width, height = image.size
        scale = _INPUT_SIZE / max(width, height)
        scale_x = int(width * scale + 0.5) / width
        scale_y = int(height * scale + 0.5) / height

        coords: list[tuple[float, float]] = []
        labels: list[float] = []
        for point in prompts.points:
            coords.append((point.x * scale_x, point.y * scale_y))
            labels.append(1.0 if point.foreground else 0.0)
        if prompts.box is not None:
            box = prompts.box
            coords.append((box.x * scale_x, box.y * scale_y))
            labels.append(2.0)  # box top-left
            coords.append(((box.x + box.width) * scale_x, (box.y + box.height) * scale_y))
            labels.append(3.0)  # box bottom-right
        else:
            coords.append((0.0, 0.0))  # padding point required by the decoder
            labels.append(-1.0)

        try:
            embedding = self._embedding(image, image_key)
            outputs = self._decoder.run(
                None,
                {
                    "image_embeddings": embedding,
                    "point_coords": np.asarray([coords], dtype=np.float32),
                    "point_labels": np.asarray([labels], dtype=np.float32),
                    "mask_input": np.zeros((1, 1, 256, 256), dtype=np.float32),
                    "has_mask_input": np.zeros(1, dtype=np.float32),
                    "orig_im_size": np.asarray([height, width], dtype=np.float32),
                },
            )
        except ProviderUnavailableError:
            raise
        except Exception as error:
            raise ProviderFailedError("MobileSAM inference failed") from error

        logits = np.asarray(outputs[0])
        if logits.ndim != 4 or logits.shape[0] != 1 or logits.shape[1] < 1:
            raise ProviderOutputError(f"Unexpected mask output shape {logits.shape}")
        mask = np.where(logits[0, 0] > config.mask_threshold, 255, 0).astype(np.uint8)
        score = float(np.asarray(outputs[1]).reshape(-1)[0])
        return SegmentationOutput(
            mask=as_binary_mask(mask, width, height),
            score=score if np.isfinite(score) else None,
            model_id=MODEL_ID,
            metadata={"engine": "onnxruntime", "input_size": _INPUT_SIZE},
        )


def create_provider(models_dir: Path) -> MobileSamProvider:
    return MobileSamProvider(models_dir)
