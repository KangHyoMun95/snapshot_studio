/** Canvas glue: decode images to pixels and encode masks as PNG. Needs a real browser. */
import { maskFromRgba, maskToGrayRgba } from './mask-image';

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Fetch an image and return its pixels (EXIF orientation applied, as it is displayed). */
export async function loadImagePixels(url: string, signal?: AbortSignal): Promise<DecodedImage> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Could not load ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is not available');
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return { width: canvas.width, height: canvas.height, rgba: data };
}

export async function loadMaskPixels(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  return maskFromRgba((await loadImagePixels(url, signal)).rgba);
}

/** Lossless PNG of a binary mask: opaque gray, exactly 0 or 255 per pixel. */
export function encodeMaskPng(mask: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('Canvas is not available'));
  const pixels = maskToGrayRgba(mask);
  context.putImageData(new ImageData(pixels, width, height), 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))),
      'image/png',
    ),
  );
}
