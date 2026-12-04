# 0007. Typography and visual style analysis

## Decision

Typography is estimated with classical image analysis and a ranking of **fonts that are
already on the machine**; no model is introduced and **no font is ever downloaded**. Exact
font identification from a raster image is not possible in general, so the API and UI call
the result what it is: measured values, estimates, and a similarity ranking of candidates.

Every reported property carries a status, a confidence and its evidence:

| Status           | Meaning                                          | Examples                                   |
| ---------------- | ------------------------------------------------ | ------------------------------------------ |
| `observed`       | measured directly from pixels or region geometry | fill colour, rotation                      |
| `estimated`      | inferred with assumptions                        | outline, shadow, size, letter/line spacing |
| `candidate`      | best-ranked option of a similarity search        | font file, family, weight, style           |
| `user_confirmed` | typed or chosen by the user                      | any property after an override             |

The estimate is never modified: user values live in a separate `overrides` map and the
response carries both `estimated` and `effective` (estimate with overrides on top).
"Looked for and not found" (no outline) is `value: null` with `evidence.detected: false`.

## Method

All coordinates are original-image pixels; the analysis works on a crop around the text
mask (an M4 text mask revision) and the text of the OCR region (or text typed by the user).

1. **Rotation** (observed): the angle that makes the row projection of the mask sharpest,
   searched around the OCR region's rotation or over +-45 degrees (recovered to within
   0.75 degrees on synthetic text rotated by 0, 8, -15 and 30 degrees).
2. **Colours, outline, shadow**: median Lab colour of the mask interior (excluding the
   anti-aliased edge band), then k-means (k = 2) on the interior. A second cluster that
   hugs the letters and wraps them on all sides is an **outline** (width = area / perimeter);
   a one-sided one is a **shadow** (offset from the best shift of the fill onto it; blur from
   fitting a blurred copy to the observed coverage); a cluster that forms its own letters is a
   **second text colour**. A shadow outside the mask is searched for in a ring around it.
3. **Lines, baselines, spacing, alignment**: row projection of the de-rotated fill mask;
   the baseline is the lowest row that still carries 35 % of the line's maximum ink, so
   descenders fall below it. Line height = median baseline distance, alignment from how line
   edges line up (needs two lines).
4. **Font matching** (`processing/font_matching.py`): for every installed font that maps all
   characters of the text (read from the font's `cmap`), render each line at the size that
   gives the observed ink height, solve the letter spacing from the observed ink width,
   compare with the observed fill mask; the best 16 fonts then get a bounded search over
   size (+-4 %), spacing (+-0.5 px) and 1 px shifts. Weight and style are separate font files
   (Pillow has no variable-font weight axis), so they are ranked as separate candidates.
5. **Rendering** (`processing/text_rendering.py`): the effective typography is drawn with
   Pillow (fill, stroke, shadow with Gaussian blur, alignment, line height, rotation) as a
   transparent PNG sized like the analysed crop, for comparison with the source. A missing
   font is an error (`font_missing`), nothing is substituted.

Fonts come from the system directories, `IMAGE_STUDIO_FONT_DIRS` and fonts uploaded by the
user (`<data_dir>/fonts`). Metadata (family, style, weight, italic, the font's own license
text and URL, coverage) is read by a small sfnt parser, so there is no new dependency.
Uploaded fonts carry the user's `license_note`; the UI and API show the font's license text
where it has one. The user is responsible for the right to use a font they upload.

## Evaluating the comparison technique

`apps/image-studio-api/scripts/evaluate_typography.py`: 12 installed fonts from different
families are rendered ("Hamburgefonts", random size 36-89 px) and ranked against all 281
installed faces that cover the text. "Equiv-1" counts a first place whose score is within
0.01 of the true font's (the pixels cannot tell them apart, e.g. metric-compatible clones).

| Mask  | Strategy                      | top-1 | top-5 | equiv-1 | s/query |
| ----- | ----------------------------- | ----- | ----- | ------- | ------- |
| clean | iou (mask overlap)            | 67 %  | 100 % | 83 %    | 2.0     |
| clean | **edge** (boundary agreement) | 75 %  | 100 % | 100 %   | 2.5     |
| clean | chamfer (boundary distance)   | 75 %  | 100 % | 92 %    | 2.7     |
| clean | combined (iou + edge)         | 67 %  | 100 % | 92 %    | 2.4     |
| noisy | iou                           | 75 %  | 92 %  | 83 %    | 1.9     |
| noisy | **edge**                      | 92 %  | 100 % | 100 %   | 2.1     |
| noisy | chamfer                       | 83 %  | 100 % | 92 %    | 2.6     |
| noisy | combined                      | 83 %  | 100 % | 92 %    | 2.4     |

`edge` is the default. This is a small sample (12 queries per row, one word, black-box
renders of fonts that are also in the candidate list), so differences of one query are
noise; it shows that boundary-based scores tolerate mask noise better than raw overlap.
SSIM, learned glyph embeddings and feature matching were **not** implemented or measured.
The strategy is replaceable (`STRATEGIES`).

Real run (Chrome + real API + PaddleOCR, 900x330 gradient poster set in C059 Bold, two
lines with a dark drop shadow): the ranking was C059 Bold 0.976, then FreeSerif Bold 0.647;
size 72.1 px (true 72), shadow offset (4, 4) with colour #1e1414 (true), line height 120 px
(true 120), fill #ffffff. The analysis took about 5 s for 281 candidate fonts. Choosing the
second candidate in the UI recorded an override while the estimate stayed C059; the rendered
overlay reproduced the observed mask with IoU 0.83 (it includes the shadow).

## Limits

- **Font identification is not claimed.** Fonts that share an outline design (clones,
  renamed releases, the same design in several families) score alike; only fonts installed
  on this machine can be candidates, so a font that is not installed is replaced by its
  nearest look-alike. Candidate scores measure shape similarity, not certainty.
- **Synthetic and one real image only.** Photographs, textured backgrounds, heavy JPEG
  artefacts, curved or perspective text, hand lettering and stylised fonts were not
  evaluated. Tight or inaccurate masks lower the scores.
- **Outline and shadow can be confused or merged.** When both exist with nearly the same
  colour (a dark outline and a dark shadow) they form one cluster and the result is whichever
  fits better, usually a shadow. Soft shadows are detected but their blur and offset are only
  accurate to a pixel or two.
- **Opacity is not observable.** Fill and shadow opacity are reported as 1.0 (`estimated`,
  no confidence): colour and opacity are mixed in the pixels. A shadow colour is the observed
  colour over this background.
- **Multi-colour text** reports the dominant colour as the fill and lists the palette;
  gradients and textures inside the letters are not modelled.
- **Letter spacing and kerning.** Spacing below 0.6 px uses Pillow's native layout (with
  kerning); larger spacing draws character by character without kerning, which makes tracked
  text slightly less exact. Ligatures are only used in native layout.
- The number of lines in the image must equal the number of lines of the text; otherwise
  matching is skipped (`line_count_mismatch`) and only the visual properties are reported.
  Vertical text, mixed sizes within one analysis and text on a curve are not supported.
- Font size is the em size in pixels of the original image; it is only meaningful together
  with the candidate font it was fitted to.
- Variable fonts are rendered at their default instance. The font cache is read once and
  refreshed on `POST /fonts/rescan` or upload, not watched.
- Confidence numbers are heuristics (see `TypographyService`), not calibrated probabilities.
