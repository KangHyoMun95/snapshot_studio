import { expect, it } from 'vitest';
import { applyMaskAsAlpha, maskFromRgba, maskToGrayRgba, maskToOverlay } from './mask-image';

it('round-trips a binary mask through gray RGBA losslessly (0 excluded, 255 selected)', () => {
  const mask = new Uint8Array([0, 255, 255, 0, 255, 0]);
  const rgba = maskToGrayRgba(mask);
  expect([...rgba.slice(0, 8)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  expect(maskFromRgba(rgba)).toEqual(mask);
});

it('overlay tints only selected pixels and clamps opacity', () => {
  const overlay = maskToOverlay(new Uint8Array([0, 255]), [10, 200, 30], 0.5);
  expect([...overlay]).toEqual([0, 0, 0, 0, 10, 200, 30, 128]);
  expect(maskToOverlay(new Uint8Array([255]), [1, 2, 3], 7)[3]).toBe(255);
  expect(maskToOverlay(new Uint8Array([255]), [1, 2, 3], -1)[3]).toBe(0);
});

it('applies the mask as alpha without touching RGB, like the server', () => {
  const rgba = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 128]);
  const out = applyMaskAsAlpha(rgba, new Uint8Array([255, 0, 255]));
  expect([...out]).toEqual([10, 20, 30, 255, 40, 50, 60, 0, 70, 80, 90, 128]);
  expect(rgba[7]).toBe(255); // input untouched
  expect(() => applyMaskAsAlpha(rgba, new Uint8Array(2))).toThrow();
});
