import { describe, expect, it } from 'vitest';
import {
  canvasToImage,
  clampToImage,
  clampZoom,
  fitTransform,
  imageToCanvas,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  zoomAt,
  type ViewTransform,
} from './view-transform';

const views: ViewTransform[] = [
  { zoom: 1, offsetX: 0, offsetY: 0 },
  { zoom: 0.25, offsetX: 40, offsetY: -12 },
  { zoom: 2.5, offsetX: -300, offsetY: 75.5 },
  { zoom: 32, offsetX: -10000, offsetY: -9000 },
];

describe('image <-> canvas', () => {
  it.each(views)('round-trips at zoom %j', (view) => {
    for (const point of [
      { x: 0, y: 0 },
      { x: 123.5, y: 456.25 },
      { x: 4000, y: 3000 },
    ]) {
      const back = canvasToImage(view, imageToCanvas(view, point));
      expect(back.x).toBeCloseTo(point.x, 9);
      expect(back.y).toBeCloseTo(point.y, 9);
    }
  });

  it('applies zoom then offset', () => {
    expect(imageToCanvas({ zoom: 2, offsetX: 10, offsetY: -5 }, { x: 3, y: 4 })).toEqual({
      x: 16,
      y: 3,
    });
  });
});

describe('fitTransform', () => {
  it('fits and centers a wide image', () => {
    const view = fitTransform({ width: 1000, height: 600 }, { width: 2000, height: 500 }, 0);
    expect(view.zoom).toBe(0.5);
    expect(imageToCanvas(view, { x: 0, y: 0 })).toEqual({ x: 0, y: 175 });
    expect(imageToCanvas(view, { x: 2000, y: 500 })).toEqual({ x: 1000, y: 425 });
  });

  it('respects the padding and survives a tiny container', () => {
    const padded = fitTransform({ width: 200, height: 200 }, { width: 100, height: 100 }, 20);
    expect(padded.zoom).toBe(1.6);
    expect(
      fitTransform({ width: 10, height: 10 }, { width: 100, height: 100 }, 20).zoom,
    ).toBeGreaterThan(0);
  });
});

describe('zoomAt', () => {
  it.each(views)('keeps the anchored image point fixed at %j', (view) => {
    const anchor = { x: 300, y: 200 };
    const before = canvasToImage(view, anchor);
    for (const factor of [0.5, 0.8, 1.25, 2]) {
      const zoomed = zoomAt(view, anchor, factor);
      const after = canvasToImage(zoomed, anchor);
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.y).toBeCloseTo(before.y, 6);
    }
  });

  it('clamps the zoom range', () => {
    expect(zoomAt({ zoom: 30, offsetX: 0, offsetY: 0 }, { x: 0, y: 0 }, 10).zoom).toBe(MAX_ZOOM);
    expect(zoomAt({ zoom: 0.03, offsetX: 0, offsetY: 0 }, { x: 0, y: 0 }, 0.01).zoom).toBe(
      MIN_ZOOM,
    );
    expect(clampZoom(1)).toBe(1);
  });

  it('keeps stored geometry independent of zoom and pan', () => {
    // The same image point must come back identical after any sequence of zoom/pan.
    const imagePoint = { x: 640, y: 360 };
    let view: ViewTransform = { zoom: 1, offsetX: 0, offsetY: 0 };
    const screen = imageToCanvas(view, imagePoint);
    view = panBy(zoomAt(zoomAt(view, screen, 3), { x: 50, y: 70 }, 0.4), 120, -80);
    const moved = imageToCanvas(view, imagePoint);
    const restored = canvasToImage(view, moved);
    expect(restored.x).toBeCloseTo(imagePoint.x, 9);
    expect(restored.y).toBeCloseTo(imagePoint.y, 9);
  });
});

describe('panBy and clampToImage', () => {
  it('pans by a screen delta without changing zoom', () => {
    expect(panBy({ zoom: 2, offsetX: 1, offsetY: 2 }, 10, -4)).toEqual({
      zoom: 2,
      offsetX: 11,
      offsetY: -2,
    });
  });

  it('clamps points into the image', () => {
    expect(clampToImage({ x: -5, y: 700 }, { width: 640, height: 480 })).toEqual({ x: 0, y: 480 });
  });
});
