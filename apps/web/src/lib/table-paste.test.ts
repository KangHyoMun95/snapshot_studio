import { describe, expect, it } from 'vitest';
import type { TableColumn } from '@/templates/types';
import { applyPaste } from './table-paste';
import { parseTsv } from './tsv';

const columns: TableColumn[] = [
  { name: 'cells.0', title: 'A', type: 'text' },
  { name: 'cells.1', title: 'B', type: 'number' },
  { name: 'bold', title: 'Đậm', type: 'checkbox' },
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
    expect(out[0]).toEqual({ cells: ['n0', 0] });
    expect(out[19]).toEqual({ cells: ['n19', 190] });
  });

  it('bắt đầu từ ô đang chọn, giữ các cột khác của dòng', () => {
    const out = applyPaste({
      current: [{ cells: ['x', 1], bold: true }],
      matrix: [['y']],
      startRow: 0,
      startCol: 0,
      columns,
      newRow: () => ({}),
    });
    expect(out).toEqual([{ cells: ['y', 1], bold: true }]);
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
    expect(out[0]).toEqual({ cells: ['a', 1], bold: true });
  });

  it('số không hợp lệ -> undefined', () => {
    const out = applyPaste({
      current: [],
      matrix: [['a', 'abc']],
      startRow: 0,
      startCol: 0,
      columns,
      newRow: () => ({}),
    });
    expect(out[0]).toEqual({ cells: ['a', undefined] });
  });
});
