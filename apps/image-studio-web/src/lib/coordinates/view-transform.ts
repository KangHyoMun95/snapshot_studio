/**
 * Image <-> canvas coordinates.
 *
 * Image coordinates are pixels of the original image (origin top-left, y down) and are
 * the only coordinates ever persisted. Canvas coordinates are screen pixels inside the
 * canvas element and are presentation state only:
 *
 *   canvas = image * zoom + offset
 */
export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface ViewTransform {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;

export const clampZoom = (zoom: number): number => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

export function imageToCanvas(view: ViewTransform, point: Point): Point {
  return { x: point.x * view.zoom + view.offsetX, y: point.y * view.zoom + view.offsetY };
}

export function canvasToImage(view: ViewTransform, point: Point): Point {
  return { x: (point.x - view.offsetX) / view.zoom, y: (point.y - view.offsetY) / view.zoom };
}

/** Largest zoom that shows the whole image inside the container, centered. */
export function fitTransform(container: Size, image: Size, padding = 16): ViewTransform {
  const availableWidth = Math.max(container.width - padding * 2, 1);
  const availableHeight = Math.max(container.height - padding * 2, 1);
  const zoom = clampZoom(Math.min(availableWidth / image.width, availableHeight / image.height));
  return {
    zoom,
    offsetX: (container.width - image.width * zoom) / 2,
    offsetY: (container.height - image.height * zoom) / 2,
  };
}

/** Change the zoom by ``factor`` keeping the image point under ``anchor`` (canvas px) fixed. */
export function zoomAt(view: ViewTransform, anchor: Point, factor: number): ViewTransform {
  const zoom = clampZoom(view.zoom * factor);
  const anchored = canvasToImage(view, anchor);
  return { zoom, offsetX: anchor.x - anchored.x * zoom, offsetY: anchor.y - anchored.y * zoom };
}

export function panBy(view: ViewTransform, dx: number, dy: number): ViewTransform {
  return { ...view, offsetX: view.offsetX + dx, offsetY: view.offsetY + dy };
}

export function clampToImage(point: Point, image: Size): Point {
  return {
    x: Math.min(Math.max(point.x, 0), image.width),
    y: Math.min(Math.max(point.y, 0), image.height),
  };
}
