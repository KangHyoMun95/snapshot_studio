import type { LeafField } from '@/form-builder/schema';
import { normalizeOptions } from '@/form-builder/registry';
import { setIn } from './path';

/** "1.234,5" / "1,234.5" / "15000" / "15 000" -> number. Không hợp lệ -> undefined. */
export function parseLooseNumber(raw: string): number | undefined {
  let s = raw.trim().replace(/[\s\u00a0₫đ$%]/g, '');
  if (s === '') return undefined;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Dấu xuất hiện sau cùng là dấu thập phân
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const digitsAfter = s.length - lastComma - 1;
    const multiple = s.split(',').length > 2;
    s = multiple || digitsAfter === 3 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0) {
    const digitsAfter = s.length - lastDot - 1;
    const multiple = s.split('.').length > 2;
    if (multiple || digitsAfter === 3) s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isNaN(n) ? undefined : n;
}

function toIsoDate(raw: string): string | undefined {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (!m) return undefined;
  return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
}

export function coerceCell(column: LeafField, raw: string): unknown {
  switch (column.type) {
    case 'number':
      return parseLooseNumber(raw);
    case 'checkbox':
      return /^(true|1|x|yes|có)$/i.test(raw.trim());
    case 'date':
      return toIsoDate(raw);
    case 'time': {
      const m = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
      return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : undefined;
    }
    case 'select': {
      const t = raw.trim();
      const hit = normalizeOptions(column.options).find(
        (o) => String(o.value) === t || o.label === t,
      );
      return column.mode === 'multiple' ? (hit ? [hit.value] : []) : hit?.value;
    }
    default:
      return raw;
  }
}

export interface ApplyPasteOptions {
  current: Record<string, unknown>[];
  matrix: string[][];
  startRow: number;
  startCol: number;
  columns: LeafField[];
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
