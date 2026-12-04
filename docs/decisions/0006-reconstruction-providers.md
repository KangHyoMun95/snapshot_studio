# 0006. Text removal and background reconstruction

## Decision

Reconstruction is a replaceable provider (`app/providers/reconstruction/base.py`). Two
providers ship, and **no method is the default for every image**: the UI lets the user
pick one or compare all ready methods on the same mask.

| Provider (`method`)                 | Kind                       | Download                         | Always available |
| ----------------------------------- | -------------------------- | -------------------------------- | ---------------- |
| `opencv` (`telea`, `navier_stokes`) | diffusion (`cv2.inpaint`)  | none                             | yes              |
| `opencv` (`shiftmap`, `fsr_fast`)   | patch-based (`cv2.xphoto`) | none (opencv-contrib, installed) | yes              |
| `lama` (`lama`)                     | deep inpainting, ONNX, CPU | 208,044,816 B, SHA-256 pinned    | after download   |

LaMa was approved by the project owner before the 208 MB weights were downloaded.
Source: https://huggingface.co/Carve/LaMa-ONNX (revision `c3c0c9e4`, file
`lama_fp32.onnx`), an ONNX port of `big-lama` from https://github.com/advimman/lama.
License: Apache-2.0 according to the hub tag and model card (not independently
verified beyond that). It reuses `onnxruntime` from the `[sam]` extra, so there is no
new Python dependency. Downloaded on first use into `<models_dir>/lama`, verified against
the pinned size and SHA-256, written atomically.

Not offered: `INPAINT_FSR_BEST` (took ~28 s on a 200x400 crop), texture synthesis and
PatchMatch implementations of our own (the xphoto ShiftMap/FSR methods cover the
patch-based family).

## Pipeline (provider independent, `processing/reconstruction.py`)

1. Union of the selected binary mask revisions (all must belong to the image and have its
   size); an empty union is rejected (`empty_mask`).
2. Grow the mask (`mask_expand_px`, default 2) to cover anti-aliasing halos.
3. Processing region = bounding box of the grown mask + `region_padding_px` (default 48).
   The provider only sees this crop and the crop of the mask.
4. Composite: only the grown-mask pixels are taken from the provider; **every other pixel is
   copied from the source**, so the result is byte-identical to the source outside the mask
   (checked in tests and on the real runs below). `feather_px > 0` blends the provider's
   output outward over that many pixels; it matters for LaMa (which redraws its whole
   crop) and does nothing for the OpenCV methods.
5. Alpha is not part of the estimate: a transparent source keeps its alpha channel.
6. The result is a new `reconstruction` asset (PNG, source size, parent = source) plus a
   `derivations` row; `reconstruction_runs` records source, mask revision ids, provider,
   method, model, parameters, effective region, filled pixels, duration, diagnostics and
   the output asset. Runs are asynchronous like OCR and segmentation (202, polling,
   interrupted runs are marked failed at startup). Nothing is ever overwritten.

## Measurements

`apps/image-studio-api/scripts/evaluate_reconstruction.py`: synthetic 420x150 images with a
known clean background, white outlined text, mask from the M4 extractor, each method
fills it. MAE is inside the filled mask (0..255); NCC is the grey-value correlation with
the clean image inside the mask (1 = same structure and phase); edge is the MAE in the 3 px
band inside the mask edge. `outside` (largest change outside the mask) was 0 in every row.
Time includes the model load for the first LaMa call (about 5-10 s per run on this CPU).

| Background            | Telea MAE/NCC | Navier-Stokes | ShiftMap       | FSR fast       | LaMa            |
| --------------------- | ------------- | ------------- | -------------- | -------------- | --------------- |
| flat                  | 1.0 / -       | **0.0** / -   | **0.0** / -    | 0.7 / -        | 1.6 / -         |
| gradient              | 2.6 / 1.00    | 1.8 / 1.00    | 3.3 / 1.00     | 4.3 / 0.99     | **1.5** / 1.00  |
| repeating stripes     | 21.3 / 0.28   | 21.0 / 0.29   | **0.1 / 1.00** | 17.1 / 0.45    | 18.5 / 0.62     |
| fine noise            | 4.5 / 0.07    | 4.5 / 0.09    | 5.5 / 0.03     | **4.2** / 0.10 | 5.1 / 0.14      |
| grid lines + diagonal | 41.4 / 0.24   | 40.3 / 0.27   | **9.2 / 0.87** | 33.4 / 0.48    | 20.0 / 0.86     |
| busy (blobs + noise)  | 22.9 / 0.66   | 23.1 / 0.63   | 29.8 / 0.57    | 25.2 / 0.72    | **21.6** / 0.68 |
| **mean MAE / NCC**    | 15.6 / 0.45   | 15.1 / 0.46   | **8.0 / 0.69** | 14.1 / 0.55    | 11.4 / 0.66     |
| latency (typical)     | 10-45 ms      | 10-30 ms      | 0.9-3 s        | 0.06-2 s       | 5-10 s          |

What this shows: diffusion methods are fastest and fine on flat and smooth areas but smear
periodic patterns and lines; ShiftMap continues patterns and lines almost exactly but is
the slowest of the OpenCV methods and can pick the wrong patch on irregular content (it was
the worst on the busy background); LaMa is the most even all-rounder on gradients, lines and
irregular content but not the best on strict periodic patterns, and is slow on CPU.
Fine random noise cannot be reconstructed by any method (NCC about 0.1): the result looks
plausible but is not the hidden texture.

Real run (Chrome, real API, 800x360 stripes + lines, text mask of 64,632 px grown to
84,382 px, crop 800x238, "compare 5 methods"): all five runs succeeded; outside the mask
the output equalled the source for every method; the source file's SHA-256 was unchanged.
MAE against the clean background inside the mask: ShiftMap 0.2, Telea 27.9, Navier-Stokes
27.7, FSR 27.4, LaMa 29.6. Durations: Telea 0.2 s, Navier-Stokes 0.1 s, FSR 2.2 s, LaMa
10.9 s, **ShiftMap 47.9 s**.

## Limits

- **Estimates, not recovery.** The pixels under the text are gone; every result is a guess,
  and the UI and API say so. Good numbers on synthetic backgrounds do not transfer to
  photographs.
- **Synthetic evaluation only**, with an accurate text mask. Real masks leave halos that
  the mask expansion only partly covers; a mask that misses text pixels leaves visible text.
- **ShiftMap cost grows quickly with the filled area** (48 s for ~84k masked pixels in a
  800x238 crop). There is no cancel button and no timeout yet; a run keeps the single
  worker of its provider busy. Prefer small regions or another method for large masks.
- **LaMa input is fixed at 512x512.** A crop larger than that is scaled down, so large
  regions are reconstructed at reduced detail (reported as `downscaled` in the run
  diagnostics and in the UI); smaller crops are padded by edge replication and used at full
  resolution, so little context is available when `region_padding_px` is small.
  CPU latency is 5-10 s per run; GPU was not evaluated.
- Patch-based methods can copy structure from the wrong place, including from nearby
  text that is not part of the mask.
- Soft masks are not accepted as input; a mask must be binary (0/255).
- Large images are processed in their processing region only, but the whole image is
  decoded and re-encoded as PNG for the result.
- Results are saved as PNG regardless of the source format (a JPEG source is not
  re-encoded as JPEG).
