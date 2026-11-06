import { describe, expect, it } from 'vitest';
import { computeScale } from './preview-scale';

const vp = { width: 1440, height: 900 as number | 'auto' };

describe('computeScale', () => {
  it('zoom cố định', () => {
    expect(computeScale(1, vp, { width: 100, height: 100 })).toBe(1);
    expect(computeScale(0.5, vp, { width: 100, height: 100 })).toBe(0.5);
  });
  it('fit theo cạnh hạn chế hơn', () => {
    expect(computeScale('fit', vp, { width: 720, height: 1000 })).toBe(0.5);
    expect(computeScale('fit', vp, { width: 2000, height: 450 })).toBe(0.5);
  });
  it('fit không phóng to quá 1', () => {
    expect(computeScale('fit', vp, { width: 4000, height: 4000 })).toBe(1);
  });
  it('height auto chỉ xét chiều ngang', () => {
    expect(computeScale('fit', { width: 1000, height: 'auto' }, { width: 500, height: 50 })).toBe(
      0.5,
    );
  });
  it('container chưa đo -> 1', () => {
    expect(computeScale('fit', vp, { width: 0, height: 0 })).toBe(1);
  });
});
