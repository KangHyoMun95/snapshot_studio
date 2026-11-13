import { describe, expect, it } from 'vitest';
import type { LeafField } from '@/form-builder/schema';
import { applyPaste, coerceCell, parseLooseNumber } from './table-paste';
import { parseTsv } from './tsv';

const columns: LeafField[] = [
  { type: 'text', name: 'product', label: 'Sản phẩm' },
  { type: 'number', name: 'qty', label: 'Số lượng' },
  { type: 'checkbox', name: 'bold', label: 'Đậm' },
];

describe('applyPaste', () => {
  it('dán 20 dòng vào bảng có 1 dòng trống -> đúng 20 dòng', () => {
    const text = Array.from({ length: 20 }, (_, i) => `n${i}\t${i * 10}`).join('\n') + '\n';
    const out = applyPaste({
      current: [{}],
      matrix: parseTsv(text),
      startRow: 0,
      startCol: 0,
      columns,
      newRow: () => ({}),
    });
    expect(out).toHaveLength(20);
    expect(out[0]).toEqual({ product: 'n0', qty: 0 });
    expect(out[19]).toEqual({ product: 'n19', qty: 190 });
  });

  it('bắt đầu từ ô đang chọn, giữ các cột khác của dòng', () => {
    const out = applyPaste({
      current: [{ product: 'x', qty: 1, bold: true }],
      matrix: [['y']],
      startRow: 0,
      startCol: 0,
      columns,
      newRow: () => ({}),
    });
    expect(out).toEqual([{ product: 'y', qty: 1, bold: true }]);
  });

  it('bỏ qua cột thừa và tôn trọng maxRows', () => {
    const out = applyPaste({
      current: [],
      matrix: [
        ['a', '1', 'x', 'dư'],
        ['b', '2'],
        ['c', '3'],
      ],
      startRow: 0,
      startCol: 0,
      columns,
      newRow: () => ({}),
      maxRows: 2,
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ product: 'a', qty: 1, bold: true });
  });
});

describe('parseLooseNumber', () => {
  it.each([
    ['15000', 15000],
    ['15.000', 15000],
    ['1.234,5', 1234.5],
    ['1,234.5', 1234.5],
    ['1,5', 1.5],
    ['1 234 567', 1234567],
    ['12,5%', 12.5],
    ['1.234.567', 1234567],
    ['', undefined],
    ['abc', undefined],
  ])('%s -> %s', (raw, expected) => expect(parseLooseNumber(raw)).toBe(expected));
});

describe('coerceCell', () => {
  it('date dd/mm/yyyy -> ISO; select theo label hoặc value', () => {
    const date: LeafField = { type: 'date', name: 'd', label: 'D' };
    expect(coerceCell(date, '13/11/2026')).toBe('2026-11-13');
    expect(coerceCell(date, 'x')).toBeUndefined();
    const sel: LeafField = {
      type: 'select',
      name: 's',
      label: 'S',
      options: [{ label: 'Hoàn tất', value: 'done' }],
    };
    expect(coerceCell(sel, 'Hoàn tất')).toBe('done');
    expect(coerceCell(sel, 'done')).toBe('done');
    expect(coerceCell(sel, 'khác')).toBeUndefined();
  });
});
