# 0003. OCR provider

## Decision

Use **PaddleOCR 3.8 on PaddlePaddle 3.3 (CPU)** behind the `OcrProvider` protocol
(`app/providers/ocr/base.py`). The engine is an optional dependency
(`pip install -e '.[ocr]'`); only `providers/ocr/paddle.py` imports it. Without it
the API still starts and an OCR run fails with the actionable code
`ocr_provider_unavailable`.

Approved by the project owner before installation (PaddleOCR was the primary
candidate named in the milestone).

## Evaluation

Only PaddleOCR was installed and measured. The other rows come from package
metadata and general knowledge, not from experiments in this repository.

| Candidate            | Polygons / rotation              | Vietnamese          | CPU install                             | License (package) | Status        |
| -------------------- | -------------------------------- | ------------------- | --------------------------------------- | ----------------- | ------------- |
| PaddleOCR (selected) | 4-point polygons, rotated lines  | measured, see below | ~1.3 GB added to `.venv`, models 226 MB | Apache-2.0        | **Measured**  |
| RapidOCR (ONNX)      | Same PaddleOCR models, polygons  | not measured        | ~55 MB (rapidocr + onnxruntime)         | Apache-2.0        | Not installed |
| EasyOCR              | Boxes with some rotation         | supports `vi`       | needs PyTorch (large)                   | Apache-2.0        | Not installed |
| Tesseract            | Line boxes, weak on rotated text | `vie` traineddata   | system package, not available here      | Apache-2.0        | Not installed |

GPU acceleration was not evaluated (the development machine has no GPU). Model
licenses were not checked individually in this session; verify them against the
PaddleOCR model cards before redistributing anything.

## Measurements (6-core CPU, no GPU)

- 900x500 image with five lines (one rotated 20 degrees): 6.5-10 s per call after
  the models are loaded; about 17 s for the first API run (includes loading).
- Polygons were accurate on upright and rotated text (rotation recovered within
  about 0.4 degrees on the sample).
- Models downloaded on first use into `~/.paddlex`: PP-OCRv5 server detector
  (85 MB) and Latin recognizer (8 MB) for Vietnamese; PP-OCRv6 medium detector
  (60 MB) and recognizer (74 MB) for English.

## Limitations (important for users)

- **Vietnamese accuracy is limited.** On a synthetic test image the recognizer
  often drops characters with stacked diacritics (for example `ộ`, `ố`, `ổ`, `ữ`,
  `ơ`), so "Tổng cộng" can come back as "Tng cng". Mean similarity to the ground
  truth was about 0.96 on that image. This is why the review screen keeps the raw
  result separate from user corrections. A recognizer trained specifically for
  Vietnamese would need a separate evaluation and approval.
- With PaddleOCR 3.8 the default pipeline ignores `lang`; Vietnamese therefore
  selects PP-OCRv5 explicitly (`latin_PP-OCRv5_mobile_rec`).
- Only a recognition score is returned per line; the detection confidence is
  `null` for this provider.
- Reading order is row by row; multi-column layouts and vertical text are not
  handled specially. Rotation is folded into (-90, 90], so upside-down text
  reports its mirrored angle.
- PaddlePaddle 3.x CPU builds crash in oneDNN on these models, so the adapter
  sets `enable_mkldnn=False`. PaddleX's connectivity probe of the model hosts
  failed although the hosts were reachable, so the adapter sets
  `PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True`; downloads still happen on first
  use and need network access to HuggingFace/ModelScope/AIStudio/BOS.
- The engine is not thread-safe: runs are serialized by `OcrProviderHolder`.

## Other decisions

- **Asynchronous runs.** `POST .../ocr-runs` returns 202 with a queued run;
  processing runs as a FastAPI background task and the client polls
  `GET .../ocr-runs/{id}`. Runs left `queued`/`running` by a crash are marked
  `failed` (`interrupted`) at the next startup.
- **Coordinates are those of the EXIF-oriented image**, as browsers display it.
  `inspect_image` now reports oriented dimensions (M1 behaviour change for JPEGs
  with EXIF orientation 5-8); stored bytes are unchanged.
- **Raw output and corrections live in separate columns** of `text_regions`
  (`corrected_*`), so a correction can never overwrite the OCR result.
- **Inference resize.** Images whose longest side exceeds `max_inference_side`
  (default 2048) are downscaled for the engine and the polygons are mapped back
  with `ResizeTransform`.
