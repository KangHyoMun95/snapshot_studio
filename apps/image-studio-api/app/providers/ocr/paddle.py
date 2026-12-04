"""PaddleOCR adapter. The only module that imports PaddleOCR or NumPy-based engine code.

PaddleOCR and PaddlePaddle are optional dependencies (``pip install -e .[ocr]``); model
files are downloaded by PaddleOCR on first use for each language.
"""

import logging
import os
from typing import Any

from PIL import Image

from app.providers.ocr.base import (
    OcrConfig,
    ProviderFailedError,
    ProviderResult,
    ProviderUnavailableError,
    RawDetection,
)

logger = logging.getLogger(__name__)

# PaddleX probes four model hosts with a very short timeout and aborts when that probe
# fails, even when the hosts are reachable. Skip the probe; downloads still happen.
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

# Engine options and a human-readable model id per API language. For Vietnamese,
# PaddleOCR 3.8 only selects its Latin recognizer (``latin_PP-OCRv5_mobile_rec``) when
# PP-OCRv5 is requested explicitly; the default PP-OCRv6 pipeline ignores ``lang``.
_ENGINES: dict[str, tuple[dict[str, str], str]] = {
    "vi": (
        {"lang": "vi", "ocr_version": "PP-OCRv5"},
        "PP-OCRv5_server_det+latin_PP-OCRv5_mobile_rec",
    ),
    "en": ({"lang": "en"}, "PP-OCRv6_medium_det+PP-OCRv6_medium_rec"),
}


class PaddleOcrProvider:
    name = "paddleocr"

    def __init__(self) -> None:
        try:
            import numpy  # noqa: F401
            from paddleocr import PaddleOCR  # noqa: F401
        except ImportError as error:
            raise ProviderUnavailableError(
                "PaddleOCR is not installed. Run: pip install -e '.[ocr]' in apps/image-studio-api"
            ) from error
        self._engines: dict[str, Any] = {}

    def _engine(self, language: str) -> Any:
        if language not in self._engines:
            from paddleocr import PaddleOCR

            try:
                self._engines[language] = PaddleOCR(
                    **_ENGINES[language][0],
                    use_doc_orientation_classify=False,
                    use_doc_unwarping=False,
                    use_textline_orientation=False,
                    # PaddlePaddle 3.x CPU builds crash in oneDNN ("ConvertPirAttribute2Runtime
                    # Attribute not support") on these models; the plain CPU kernels work.
                    enable_mkldnn=False,
                )
            except Exception as error:  # model download or load failure
                logger.exception("Could not load PaddleOCR models for %s", language)
                raise ProviderUnavailableError(
                    "PaddleOCR models could not be loaded (check the network on first use)"
                ) from error
        return self._engines[language]

    def recognize(self, image: Image.Image, config: OcrConfig) -> ProviderResult:
        import numpy as np

        engine = self._engine(config.language)
        # PaddleOCR expects BGR channel order.
        array = np.ascontiguousarray(np.asarray(image.convert("RGB"))[:, :, ::-1])
        try:
            results = engine.predict(array)
        except Exception as error:
            raise ProviderFailedError("PaddleOCR inference failed") from error

        detections: list[RawDetection] = []
        for page in results:
            texts = page["rec_texts"]
            scores = page["rec_scores"]
            polygons = page["rec_polys"]
            for polygon, text, score in zip(polygons, texts, scores, strict=True):
                detections.append(
                    RawDetection(
                        polygon=[(float(x), float(y)) for x, y in polygon],
                        text=text,
                        # PaddleOCR reports one score per line (recognition); detection
                        # confidence is not exposed per box by this pipeline.
                        detection_confidence=None,
                        recognition_confidence=float(score),
                        language=config.language,
                    )
                )
        return ProviderResult(
            detections=detections,
            model_id=_ENGINES[config.language][1],
            metadata={"engine": "paddleocr"},
        )


def create_paddle_provider() -> PaddleOcrProvider:
    return PaddleOcrProvider()
