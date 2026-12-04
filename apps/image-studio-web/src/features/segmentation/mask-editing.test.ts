import { describe, expect, it } from 'vitest';
import {
  applyStroke,
  canRedo,
  canUndo,
  commitStroke,
  countSelected,
  emptyHistory,
  isBinary,
  redo,
  renderMask,
  stampDisc,
  undo,
  type Stroke,
} from './mask-editing';

const size = { width: 20, height: 10 };
const blank = () => new Uint8Array(size.width * size.height);
const at = (mask: Uint8Array, x: number, y: number) => mask[y * size.width + x];

describe('brush', () => {
  it('stamps a disc in image pixels and clips at the borders', () => {
    const mask = blank();
    stampDisc(mask, size, 5.5, 5.5, 2, 255);
    expect(at(mask, 5, 5)).toBe(255);
    expect(at(mask, 9, 5)).toBe(0); // 4 px away: outside the brush
    expect(countSelected(mask)).toBeGreaterThan(8);
    const edge = blank();
    stampDisc(edge, size, 0, 0, 3, 255);
    expect(at(edge, 0, 0)).toBe(255);
    expect(edge.length).toBe(200); // never writes outside the grid
  });

  it('keeps the mask binary and strokes are gap free', () => {
    const mask = blank();
    applyStroke(mask, size, {
      mode: 'add',
      radius: 1,
      points: [
        [1, 5],
        [18, 5],
      ],
    });
    expect(isBinary(mask)).toBe(true);
    for (let x = 1; x <= 18; x += 1) expect(at(mask, x, 5)).toBe(255);
  });

  it('subtract clears pixels and add selects them', () => {
    const base = new Uint8Array(size.width * size.height).fill(255);
    const out = renderMask(base, size, [
      { mode: 'subtract', radius: 2, points: [[10, 5]] },
      { mode: 'add', radius: 0.6, points: [[10.5, 5.5]] },
    ]);
    expect(at(out, 8, 5)).toBe(0);
    expect(at(out, 10, 5)).toBe(255); // re-added
    expect(base.every((v) => v === 255)).toBe(true); // base is never mutated
  });

  it('gives the same pixels regardless of how a stroke is sampled (zoom independent)', () => {
    const coarse: Stroke = {
      mode: 'add',
      radius: 1.5,
      points: [
        [2, 2],
        [16, 7],
      ],
    };
    const fine: Stroke = {
      mode: 'add',
      radius: 1.5,
      points: Array.from({ length: 15 }, (_, i): [number, number] => [2 + i, 2 + (i * 5) / 14]),
    };
    const a = renderMask(blank(), size, [coarse]);
    const b = renderMask(blank(), size, [fine]);
    const difference = a.reduce((sum, value, i) => sum + (value !== b[i] ? 1 : 0), 0);
    expect(difference).toBeLessThan(6); // equal up to boundary pixels
  });
});

describe('undo / redo', () => {
  const strokeA: Stroke = { mode: 'add', radius: 2, points: [[5, 5]] };
  const strokeB: Stroke = { mode: 'add', radius: 2, points: [[15, 5]] };

  it('replays strokes from the base mask', () => {
    let history = commitStroke(commitStroke(emptyHistory, strokeA), strokeB);
    const both = renderMask(blank(), size, history.strokes);
    expect(at(both, 5, 5)).toBe(255);
    expect(at(both, 15, 5)).toBe(255);

    history = undo(history);
    const first = renderMask(blank(), size, history.strokes);
    expect(at(first, 5, 5)).toBe(255);
    expect(at(first, 15, 5)).toBe(0);
    expect(canUndo(history) && canRedo(history)).toBe(true);

    history = redo(history);
    expect(renderMask(blank(), size, history.strokes)).toEqual(both);
  });

  it('is a no-op when there is nothing to undo or redo and drops redo after a new edit', () => {
    expect(undo(emptyHistory)).toBe(emptyHistory);
    expect(redo(emptyHistory)).toBe(emptyHistory);
    const undone = undo(commitStroke(emptyHistory, strokeA));
    expect(canRedo(undone)).toBe(true);
    expect(canRedo(commitStroke(undone, strokeB))).toBe(false);
    expect(canUndo(emptyHistory)).toBe(false);
  });
});
