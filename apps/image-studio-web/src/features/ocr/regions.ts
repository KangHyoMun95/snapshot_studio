import type { BoundingBox, PolygonPoints, TextRegion } from '@/lib/api/ocr';

export const effectiveText = (region: TextRegion): string =>
  region.corrected_text ?? region.raw_text;

export const effectivePolygon = (region: TextRegion): PolygonPoints =>
  region.corrected_polygon ?? region.raw_polygon;

export const effectiveBox = (region: TextRegion): BoundingBox =>
  region.corrected_bbox ?? region.raw_bbox;

export const isCorrected = (region: TextRegion): boolean => region.corrected_at !== null;

/** Smallest integer half-open box covering the polygon (same rule as the API). */
export function polygonBounds(points: PolygonPoints): BoundingBox {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.floor(Math.min(...xs));
  const y = Math.floor(Math.min(...ys));
  return {
    x,
    y,
    width: Math.ceil(Math.max(...xs)) - x,
    height: Math.ceil(Math.max(...ys)) - y,
  };
}

export const samePolygon = (a: PolygonPoints, b: PolygonPoints): boolean =>
  a.length === b.length && a.every(([x, y], index) => x === b[index]?.[0] && y === b[index]?.[1]);

export function formatConfidence(value: number | null): string {
  return value === null ? 'Không có' : `${Math.round(value * 100)}%`;
}

export function confidenceColor(value: number | null): string {
  if (value === null) return '#64748b';
  if (value >= 0.9) return '#059669';
  if (value >= 0.7) return '#d97706';
  return '#dc2626';
}
