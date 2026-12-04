/** Pixel conversions between masks and RGBA buffers (no canvas needed, so testable). */
import { EXCLUDED, SELECTED } from './mask-editing';

export type Rgb = [number, number, number];

/** RGBA overlay: selected pixels tinted with ``color`` at ``opacity`` (0..1), the rest clear. */
export function maskToOverlay(mask: Uint8Array, color: Rgb, opacity: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mask.length * 4);
  const alpha = Math.round(Math.min(Math.max(opacity, 0), 1) * 255);
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] === SELECTED) {
      out[i * 4] = color[0];
      out[i * 4 + 1] = color[1];
      out[i * 4 + 2] = color[2];
      out[i * 4 + 3] = alpha;
    }
  }
  return out;
}

/** Copy of ``rgba`` whose alpha is multiplied by the mask (RGB kept, like the server). */
export function applyMaskAsAlpha(rgba: Uint8ClampedArray, mask: Uint8Array): Uint8ClampedArray {
  if (rgba.length !== mask.length * 4) throw new Error('Image and mask sizes differ');
  const out = rgba.slice();
  for (let i = 0; i < mask.length; i += 1) {
    out[i * 4 + 3] = Math.round(((out[i * 4 + 3] ?? 255) * (mask[i] ?? 0)) / 255);
  }
  return out;
}

/** Mask from RGBA pixels of a decoded gray PNG. Anything >= 128 counts as selected. */
export function maskFromRgba(rgba: Uint8ClampedArray): Uint8Array {
  const mask = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < mask.length; i += 1) {
    mask[i] = (rgba[i * 4] ?? 0) >= 128 ? SELECTED : EXCLUDED;
  }
  return mask;
}

/** Opaque gray RGBA (r = g = b = mask value) ready to be encoded as a PNG. */
export function maskToGrayRgba(mask: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mask.length * 4);
  for (let i = 0; i < mask.length; i += 1) {
    const value = mask[i] ?? 0;
    out[i * 4] = value;
    out[i * 4 + 1] = value;
    out[i * 4 + 2] = value;
    out[i * 4 + 3] = 255;
  }
  return out;
}
