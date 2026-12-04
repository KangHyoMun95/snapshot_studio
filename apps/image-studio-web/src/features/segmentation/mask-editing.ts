/**
 * Binary mask editing on the original image's pixel grid (0 = excluded, 255 = selected).
 *
 * A mask is a row-major ``Uint8Array`` of ``width * height`` values. Brush strokes are
 * recorded in image coordinates, so the same stroke gives the same pixels at any zoom,
 * and undo/redo replays them from the saved base mask.
 */
export const EXCLUDED = 0;
export const SELECTED = 255;

export type StrokeMode = 'add' | 'subtract';

export interface Stroke {
  mode: StrokeMode;
  /** Brush radius in image pixels. */
  radius: number;
  points: [number, number][];
}

export interface MaskSize {
  width: number;
  height: number;
}

/** Fill the disc of ``radius`` around (cx, cy) — pixel centres inside the circle. */
export function stampDisc(
  mask: Uint8Array,
  { width, height }: MaskSize,
  cx: number,
  cy: number,
  radius: number,
  value: number,
): void {
  const r2 = radius * radius;
  const top = Math.max(0, Math.ceil(cy - radius - 0.5));
  const bottom = Math.min(height - 1, Math.floor(cy + radius - 0.5));
  for (let y = top; y <= bottom; y += 1) {
    const dy = y + 0.5 - cy;
    const span = Math.sqrt(Math.max(r2 - dy * dy, 0));
    const left = Math.max(0, Math.ceil(cx - span - 0.5));
    const right = Math.min(width - 1, Math.floor(cx + span - 0.5));
    if (left <= right) mask.fill(value, y * width + left, y * width + right + 1);
  }
}

/** Stamp a stroke segment from ``from`` to ``to`` without gaps. */
export function stampSegment(
  mask: Uint8Array,
  size: MaskSize,
  from: [number, number],
  to: [number, number],
  radius: number,
  value: number,
): void {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.ceil(distance / Math.max(radius / 2, 0.5)));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    stampDisc(
      mask,
      size,
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
      radius,
      value,
    );
  }
}

export function applyStroke(mask: Uint8Array, size: MaskSize, stroke: Stroke): void {
  const value = stroke.mode === 'add' ? SELECTED : EXCLUDED;
  const [first, ...rest] = stroke.points;
  if (!first) return;
  stampDisc(mask, size, first[0], first[1], stroke.radius, value);
  let previous = first;
  for (const point of rest) {
    stampSegment(mask, size, previous, point, stroke.radius, value);
    previous = point;
  }
}

/** Base mask with all strokes applied, as a new array. */
export function renderMask(base: Uint8Array, size: MaskSize, strokes: Stroke[]): Uint8Array {
  const result = base.slice();
  for (const stroke of strokes) applyStroke(result, size, stroke);
  return result;
}

export function countSelected(mask: Uint8Array): number {
  let total = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i] === SELECTED) total += 1;
  return total;
}

export function isBinary(mask: Uint8Array): boolean {
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] !== EXCLUDED && mask[i] !== SELECTED) return false;
  }
  return true;
}

/** Undo/redo history of strokes over an immutable base mask. */
export interface EditHistory {
  strokes: Stroke[];
  redo: Stroke[];
}

export const emptyHistory: EditHistory = { strokes: [], redo: [] };

export const commitStroke = (history: EditHistory, stroke: Stroke): EditHistory => ({
  strokes: [...history.strokes, stroke],
  redo: [], // a new edit discards the redo branch
});

export const undo = (history: EditHistory): EditHistory => {
  const last = history.strokes.at(-1);
  return last ? { strokes: history.strokes.slice(0, -1), redo: [...history.redo, last] } : history;
};

export const redo = (history: EditHistory): EditHistory => {
  const next = history.redo.at(-1);
  return next ? { strokes: [...history.strokes, next], redo: history.redo.slice(0, -1) } : history;
};

export const canUndo = (history: EditHistory): boolean => history.strokes.length > 0;
export const canRedo = (history: EditHistory): boolean => history.redo.length > 0;
