/** Pure geometry helpers for the text mask editor (original-image pixel coordinates). */
import type { BoundingBox, PolygonPoints } from '@/lib/api/ocr';
import { clampZoom, type Size, type ViewTransform } from '@/lib/coordinates/view-transform';

/** Ray casting. Points on the boundary count as inside for the left/top edges only. */
export function pointInPolygon(x: number, y: number, polygon: PolygonPoints): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i] ?? [0, 0];
    const [xj, yj] = polygon[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(polygon: PolygonPoints): number {
  let total = 0;
  polygon.forEach(([x1, y1], index) => {
    const [x2, y2] = polygon[(index + 1) % polygon.length] ?? [x1, y1];
    total += x1 * y2 - x2 * y1;
  });
  return Math.abs(total) / 2;
}

/** Id of the smallest region containing the point, so a small region inside a large one wins. */
export function regionAt(
  regions: { id: string; polygon: PolygonPoints }[],
  x: number,
  y: number,
): string | null {
  let best: { id: string; area: number } | null = null;
  for (const region of regions) {
    if (!pointInPolygon(x, y, region.polygon)) continue;
    const area = polygonArea(region.polygon);
    if (!best || area < best.area) best = { id: region.id, area };
  }
  return best?.id ?? null;
}

/** View that centres ``box`` in the container with ``padding`` screen pixels around it. */
export function fitBox(container: Size, box: BoundingBox, padding = 48): ViewTransform {
  const zoom = clampZoom(
    Math.min(
      Math.max(container.width - padding * 2, 1) / Math.max(box.width, 1),
      Math.max(container.height - padding * 2, 1) / Math.max(box.height, 1),
    ),
  );
  return {
    zoom,
    offsetX: container.width / 2 - (box.x + box.width / 2) * zoom,
    offsetY: container.height / 2 - (box.y + box.height / 2) * zoom,
  };
}

/** Pixel (column, row) that contains an image-space point; used for the coordinate readout. */
export const pixelAt = (x: number, y: number): [number, number] => [Math.floor(x), Math.floor(y)];
