import type { FormValues, TableColumn } from '@/templates/types';
import { setIn } from './path';

export function coerceCell(column: TableColumn, raw: string): unknown {
  switch (column.type) {
    case 'number': {
      const n = Number(raw.replace(/\s/g, '').replace(',', '.'));
      return raw.trim() === '' || Number.isNaN(n) ? undefined : n;
    }
    case 'checkbox':
      return /^(true|1|x|yes|có)$/i.test(raw.trim());
    default:
      return raw;
  }
}

export interface ApplyPasteOptions {
  current: Record<string, unknown>[];
  matrix: string[][];
  startRow: number;
  startCol: number;
  columns: TableColumn[];
  newRow: () => Record<string, unknown>;
  maxRows?: number;
}

/**
 * Điền ma trận đã dán vào danh sách dòng, bắt đầu từ (startRow, startCol).
 * Dòng vượt quá độ dài hiện tại được tạo mới => dán 20 dòng sẽ ra đúng 20 dòng.
 */
export function applyPaste(o: ApplyPasteOptions): Record<string, unknown>[] {
  const next = [...o.current];
  o.matrix.forEach((cells, r) => {
    const idx = o.startRow + r;
    if (o.maxRows !== undefined && idx >= o.maxRows) return;
    let row: Record<string, unknown> = next[idx] ? { ...next[idx] } : o.newRow();
    cells.forEach((raw, c) => {
      const col = o.columns[o.startCol + c];
      if (col) row = setIn(row, col.name, coerceCell(col, raw));
    });
    next[idx] = row;
  });
  return next;
}

export type { FormValues };
