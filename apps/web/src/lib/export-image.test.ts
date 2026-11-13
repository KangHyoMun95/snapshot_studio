import { describe, expect, it } from 'vitest';
import {
  buildFileName,
  clampQuality,
  computeOutputSize,
  formatBytes,
  formatTimestamp,
} from './export-image';

describe('formatTimestamp / buildFileName', () => {
  const d = new Date(2026, 10, 6, 9, 5, 3); // 06/11/2026 09:05:03 giờ địa phương
  it('yyyyMMdd-HHmmss có đệm số 0', () => expect(formatTimestamp(d)).toBe('20261106-090503'));
  it('<snap-id>_<timestamp>.<ext>', () => {
    expect(buildFileName('excel-sheet-pc', 'png', d)).toBe('excel-sheet-pc_20261106-090503.png');
    expect(buildFileName('excel-sheet-pc', 'jpg', d)).toBe('excel-sheet-pc_20261106-090503.jpg');
    expect(buildFileName('excel-sheet-pc', 'webp', d)).toBe('excel-sheet-pc_20261106-090503.webp');
  });
});

describe('computeOutputSize', () => {
  it('1440×900 ở 2x = 2880×1800', () => {
    expect(computeOutputSize(1440, 900, 2)).toEqual({ width: 2880, height: 1800 });
  });
  it('1x và 3x', () => {
    expect(computeOutputSize(1440, 900, 1)).toEqual({ width: 1440, height: 900 });
    expect(computeOutputSize(390, 844, 3)).toEqual({ width: 1170, height: 2532 });
  });
});

describe('clampQuality', () => {
  it('giới hạn trong 0.6–1.0', () => {
    expect(clampQuality(0.2)).toBe(0.6);
    expect(clampQuality(5)).toBe(1);
    expect(clampQuality(0.85)).toBe(0.85);
  });
  it('NaN -> mặc định 0.85', () => expect(clampQuality(NaN)).toBe(0.85));
});

describe('formatBytes', () => {
  it('đổi đơn vị', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MB');
  });
});
