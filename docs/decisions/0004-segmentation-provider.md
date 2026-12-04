# 0004. Segmentation provider

## Decision

Use **MobileSAM exported to ONNX, run with ONNX Runtime on the CPU**, behind the
`SegmentationProvider` protocol (`app/providers/segmentation/base.py`). The engine is an
optional dependency (`pip install -e '.[sam]'`, adds `onnxruntime`); only
`providers/segmentation/mobile_sam.py` imports it. Without it the API still starts and a
run fails with `segmentation_provider_unavailable`.

Approved by the project owner before installation (chosen over an OpenCV GrabCut baseline
and a GrabCut + MobileSAM combination).

## Evaluation

Only MobileSAM was installed and measured. The other rows come from package/model-hub
metadata, not from experiments in this repository.

| Candidate                 | Prompts                 | Mask   | CPU / size                                      | License (hub tag)        | Status       |
| ------------------------- | ----------------------- | ------ | ----------------------------------------------- | ------------------------ | ------------ |
| MobileSAM ONNX (selected) | points + box            | binary | CPU; encoder 28.2 MB + decoder 16.5 MB          | MIT (Acly/MobileSAM)     | **Measured** |
| OpenCV GrabCut            | box + fg/bg hints       | binary | no download (cv2 already installed via paddlex) | Apache-2.0 (OpenCV)      | Not measured |
| SlimSAM (ONNX)            | points + box            | binary | encoder ~9-23 MB, decoder ~5-17 MB              | Apache-2.0               | Not measured |
| SAM 2.1 tiny              | points + box            | binary | ~156 MB weights                                 | Apache-2.0               | Not measured |
| RMBG-1.4 / U2-Net (rembg) | none (automatic cutout) | soft   | 44-176 MB                                       | RMBG: "other"; rembg MIT | Not measured |

GPU/VRAM was not evaluated (no GPU on the development machine). The largest model was not
assumed to be best: MobileSAM is the smallest SAM-family option that exposes both prompt
types.

## Measurements (6-core CPU, no GPU)

- Synthetic 640x480 image (disc and square on a textured background): the first call
  (image encoding) took about 1.2 s; further prompts on the same image took about 0.1 s
  because the embedding is cached. Mask IoU against the true shapes was 0.995 for a box,
  0.994 for one foreground point, and 1.000 for a point plus a background point that
  excluded the other object.
- Through the API on an 800x500 image, including the one-time model download and session
  loading: 22.7 s; later runs are a few seconds.
- Model files: 44.7 MB, downloaded from a pinned Hugging Face revision and verified against
  pinned size and SHA-256 before use (a mismatch is rejected and nothing is kept).

## Limitations

- **A prompt is required.** SAM's decoder is prompt driven; there is no automatic
  "find the foreground" mode, so the provider declares `requires_prompt = true` and the
  service rejects empty prompts. The UI offers a box and foreground/background points.
- **Binary masks only** (`supports_soft_mask = false`): edges are hard (no feathering or
  matting), so cut-outs of hair or glass look jagged. Soft masks are representable in the
  format (`MaskKind.SOFT`) but no provider produces them yet.
- **One mask per run.** The single-mask decoder is used; no multi-mask choice.
- Ambiguity is real: a box around an object also selects what touches it (in the manual
  test a drop shadow was included and had to be removed with the brush).
- The decoder works on low-resolution logits that are upsampled to the image size, so
  boundaries are less precise on large images.
- The embedding cache is in memory (2 images) and is lost on restart.
- Browser editing holds the full-resolution mask in memory and replays strokes for undo;
  it is comfortable for photos up to a few megapixels and slow for very large images.
- The first run needs network access to download the weights.

## Other decisions

- **Mask format**: 8-bit single-channel PNG, exactly the EXIF-oriented image size; binary
  masks use 0 = excluded and 255 = selected, and the server rejects anything else. A mask
  is a regular asset of kind `mask`, with metadata (run, parent revision, origin, selected
  pixels, score, provenance) in table `masks`.
- **Revisions** are new masks chained to their parent (`parent_mask_id` and the asset
  parent); nothing is overwritten and a mask with revisions cannot be deleted. The
  browser sends the full edited mask as a PNG.
- **Transparent foreground** is an `intermediate` asset made from the source RGB with the
  mask as alpha (RGB is kept unchanged where alpha is 0), recorded in table `derivations`
  with its source and mask. The same mask always returns the same asset.
- **Runs** are asynchronous like OCR (202, background task, polling, `interrupted` on
  restart). Prompt coordinates are original-image pixels and are validated against the
  image and the provider's declared capabilities; unsupported prompt types are rejected,
  never emulated.
