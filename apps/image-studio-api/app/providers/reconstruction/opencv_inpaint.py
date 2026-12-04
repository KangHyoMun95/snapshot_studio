"""OpenCV reconstruction methods. No model files, always available.

``telea`` and ``navier_stokes`` are classic diffusion methods (``cv2.inpaint``): fast,
good on flat and smooth areas, they smear on texture and patterns. ``shiftmap`` and
``fsr_fast`` are patch-based (``cv2.xphoto.inpaint``, opencv-contrib): they copy
structure from the surroundings, slower, better on repeating patterns and fine texture,
and can copy the wrong patch. ``INPAINT_FSR_BEST`` exists but took ~28 s on a 200x400
crop, so it is deliberately not offered.
"""

import time

import cv2
import numpy as np

from app.processing.geometry import BoundingBox
from app.providers.reconstruction.base import (
    ProviderFailedError,
    ReconstructionConfig,
    ReconstructionOutput,
)

NAME = "opencv"
METHODS = ("telea", "navier_stokes", "shiftmap", "fsr_fast")


class OpenCvInpaintProvider:
    name = NAME
    methods = METHODS
    model_id = f"opencv {cv2.__version__}"

    def reconstruct(
        self,
        image: np.ndarray,
        mask: np.ndarray,
        region: BoundingBox,
        config: ReconstructionConfig,
    ) -> ReconstructionOutput:
        started = time.perf_counter()
        bgr = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)
        try:
            if config.method in ("telea", "navier_stokes"):
                flag = cv2.INPAINT_TELEA if config.method == "telea" else cv2.INPAINT_NS
                filled = cv2.inpaint(bgr, mask, config.inpaint_radius, flag)
            elif config.method in ("shiftmap", "fsr_fast"):
                flag = (
                    cv2.xphoto.INPAINT_SHIFTMAP
                    if config.method == "shiftmap"
                    else cv2.xphoto.INPAINT_FSR_FAST
                )
                filled = np.zeros_like(bgr)
                # xphoto's mask is the opposite: non-zero marks the KNOWN pixels.
                cv2.xphoto.inpaint(bgr, 255 - mask, filled, flag)
            else:
                raise ValueError(f"Unknown method: {config.method}")
        except cv2.error as error:
            raise ProviderFailedError(f"OpenCV failed: {error}") from error
        result = cv2.cvtColor(filled, cv2.COLOR_BGR2RGB)
        return ReconstructionOutput(
            image=result,
            model_id=self.model_id,
            metadata={"library": "opencv", "version": cv2.__version__, "method": config.method},
            diagnostics={
                "masked_pixels": int((mask > 0).sum()),
                "inference_ms": round((time.perf_counter() - started) * 1000),
            },
        )


def create_provider() -> OpenCvInpaintProvider:
    return OpenCvInpaintProvider()
