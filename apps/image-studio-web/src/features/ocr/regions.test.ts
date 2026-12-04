import { expect, it } from 'vitest';
import type { TextRegion } from '@/lib/api/ocr';
import { region } from './fixtures';
import {
  confidenceColor,
  effectiveBox,
  effectivePolygon,
  effectiveText,
  formatConfidence,
  polygonBounds,
  samePolygon,
} from './regions';

it('uses corrections when present and raw values otherwise', () => {
  expect(effectiveText(region)).toBe('raw');
  expect(effectivePolygon(region)).toBe(region.raw_polygon);
  expect(effectiveBox(region)).toBe(region.raw_bbox);

  const corrected: TextRegion = {
    ...region,
    corrected_text: 'fixed',
    corrected_polygon: [
      [1, 2],
      [3, 2],
      [3, 4],
    ],
    corrected_bbox: { x: 1, y: 2, width: 2, height: 2 },
    corrected_at: '2026-12-04T00:00:00.000Z',
  };
  expect(effectiveText(corrected)).toBe('fixed');
  expect(effectiveBox(corrected)).toEqual({ x: 1, y: 2, width: 2, height: 2 });
  expect(region.raw_text).toBe('raw');
});

it('computes the same half-open bounds as the API', () => {
  expect(
    polygonBounds([
      [10.2, 20.7],
      [110.5, 20.7],
      [110.5, 50.1],
      [10.2, 50.1],
    ]),
  ).toEqual({ x: 10, y: 20, width: 101, height: 31 });
});

it('compares polygons and formats confidence', () => {
  expect(
    samePolygon(
      region.raw_polygon,
      region.raw_polygon.map(([x, y]) => [x, y]),
    ),
  ).toBe(true);
  expect(samePolygon(region.raw_polygon, [[10, 20]])).toBe(false);
  expect(formatConfidence(0.974)).toBe('97%');
  expect(formatConfidence(null)).toBe('Không có');
  expect(confidenceColor(0.95)).not.toBe(confidenceColor(0.5));
});
