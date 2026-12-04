# 0005. Text mask extraction

## Decision

Extract text pixels with **OpenCV colour analysis inside the OCR region** (hybrid
OCR-guided baseline), refine with morphology, and let the user fix the rest with a brush.
No model is introduced. The default method is `local_contrast`.

A text box is not a text mask: inside the region the code decides per pixel whether it
differs from the _local background_, and only those pixels are selected. Region geometry
(OCR polygon with user corrections, or a custom box / polygon / rotated box) bounds the
work; the result is pasted back at the crop offset so masks keep the original-image
geometry.

## Approaches considered

| Approach                           | Outcome                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Colour distance to one background  | Implemented (`color_distance`). Excellent on flat backgrounds, fails on gradients.                                                 |
| Local background + colour distance | Implemented (`local_contrast`, default). Handles gradients; Otsu threshold.                                                        |
| Adaptive thresholding (grey)       | Implemented (`adaptive_threshold`). Works at very low contrast, fattens edges.                                                     |
| Connected components, morphology   | Used for refinement (open, close, erode, dilate, component filter, hole filling).                                                  |
| k-means colour clustering          | Not implemented or measured; would need a text/background choice rule.                                                             |
| Hi-SAM or another text model       | **Not evaluated** (no weights downloaded, no license/size check). Only worth it if the baseline measurably fails on real material. |

## Measurements

`apps/image-studio-api/scripts/evaluate_text_masks.py` renders text with known pixels
(fill, outline, shadow) and compares masks by IoU on a 420x120 image, CPU, one region.

| Case                         | whole box | color_distance | local_contrast | adaptive_threshold |
| ---------------------------- | --------- | -------------- | -------------- | ------------------ |
| dark text, plain light       | 0.28      | 0.99           | 0.99           | 0.93               |
| light text, plain dark       | 0.28      | 0.98           | 0.98           | 0.93               |
| white text, colour gradient  | 0.28      | 0.42           | 0.96           | 0.94               |
| dark text, noise (sigma 12)  | 0.28      | 0.99           | 0.98           | 0.86               |
| low contrast (dE about 14)   | 0.28      | 0.98           | 0.98           | 0.97               |
| outline + shadow (automatic) | 0.64      | 0.34           | 0.52           | 0.27               |
| multicolour letters          | 0.28      | 0.99           | 0.99           | 0.93               |
| rotated 12 degrees           | 0.10      | 0.93           | 0.93           | 0.85               |
| dark text, stripe pattern    | 0.28      | 0.97           | 0.97           | 0.82               |
| **mean IoU**                 | 0.30      | 0.84           | **0.92**       | 0.84               |

Per region the extraction takes about 1-7 ms (about 100 ms for the first call, OpenCV
warm-up). With the threshold lowered to 15 the outline + shadow case reaches IoU 0.99 for
`color_distance` and 0.83 for `local_contrast`.

Verified in a real Chrome against the real PaddleOCR output of a synthetic 800x360 image
(gradient background, white text with a dark outline): masks generated for an OCR region,
the checkbox that includes outlines raised the selection from 22,817 to 23,814 px, the
subtract brush carved a glyph stem at 257% zoom, the saved revision came back as a binary
PNG whose selected count equalled the server's, the generated masks and earlier revision
stayed, and the soft mask held intermediate values.

## Limits

- **Synthetic data only.** No photographs, textured real-world backgrounds, JPEG
  artefacts, curved or perspective text were measured. Treat the numbers as relative.
- Colour-based extraction cannot separate text from background pixels of the same colour,
  and it cannot tell text from other foreground inside the region (a logo or a bright
  object under the box is selected too). The brush exists for these cases.
- **Outline and shadow need a lower threshold.** The automatic (Otsu) threshold separates
  the strongest class (the fill) from the rest, so dark outlines and soft shadows are left
  out; the UI exposes this as an opt-in checkbox (threshold 15) that can also pick up
  background noise. Edge expansion also helps with anti-aliasing.
- `local_contrast` estimates the background with a median window of about 0.8 times the
  region's short side. Very bold fonts, regions that are mostly text, or busy patterns
  with the period of the window can bias it; `window_px` overrides the window.
- A region that is almost entirely text has no clean border to sample for
  `color_distance`; the region is padded by 2 px by default for that reason.
- Low-contrast text below `min_contrast` (default 8 dE) is reported as empty with the
  warnings `low_contrast` and `no_text_pixels_found` instead of inventing pixels; the
  empty mask is still stored.
- Soft masks are a Gaussian blur of a binary mask, not matting: they do not recover real
  partial coverage. Nothing consumes them yet (text removal is M5).
- Slanted polygon edges can differ by up to one boundary pixel from an exact
  centre-in-polygon rule when the crop is very large (supersampling factor shrinks to
  bound memory).
- Overlapping regions are processed independently; combining masks is an explicit user
  action.

## Dependencies

`opencv-contrib-python>=4.10,<5` is now a direct dependency of the API. It was already
installed through PaddleOCR (the same distribution), so the environment does not change;
it is declared because text masks no longer depend on the optional `[ocr]` extra.
