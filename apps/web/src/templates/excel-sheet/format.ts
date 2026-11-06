import type { ExcelColumn } from './schema';

type ColumnType = ExcelColumn['type'];

/** 0 -> A, 25 -> Z, 26 -> AA ... */
export function colLetter(index: number): string {
  let n = index;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** 'B3' -> { col: 1, row: 3 } (row tính từ 1); không hợp lệ -> null. */
export function parseAddress(address: string): { col: number; row: number } | null {
  const m = /^([A-Za-z]{1,2})([1-9]\d*)$/.exec(address.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

/**
 * Đọc số từ chuỗi người dùng nhập, chấp nhận cả kiểu Việt (1.234,56) lẫn kiểu quốc tế (1234.56).
 * Chỉ có một dấu '.' dạng nhóm nghìn (1.234.567) được hiểu là phân cách hàng nghìn.
 */
export function parseNumber(raw: string | undefined): number {
  if (raw === undefined) return NaN;
  let s = raw.trim().replace(/\s|₫|đ|VND/gi, '');
  if (s === '') return NaN;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    const decimalIsComma = s.lastIndexOf(',') > s.lastIndexOf('.');
    s = decimalIsComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (hasComma) {
    s = s.replace(',', '.');
  } else if (hasDot && /^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/** Giá trị số của ô theo kiểu cột (percent: "42%" hoặc 0.42 đều thành 0.42). */
export function toNumber(raw: string | undefined, type: ColumnType): number {
  if (raw === undefined) return NaN;
  if (type === 'percent' && raw.trim().endsWith('%')) {
    const n = parseNumber(raw.trim().slice(0, -1));
    return Number.isNaN(n) ? NaN : n / 100;
  }
  return parseNumber(raw);
}

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 2 });

function formatDate(raw: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw.trim());
  if (dmy) return `${dmy[1]!.padStart(2, '0')}/${dmy[2]!.padStart(2, '0')}/${dmy[3]}`;
  return raw;
}

/** Hiển thị ô theo kiểu dữ liệu của cột, dùng Intl.NumberFormat('vi-VN'). Không hiểu được thì giữ nguyên. */
export function formatCell(raw: string | undefined, type: ColumnType): string {
  if (raw === undefined || raw === '') return '';
  if (type === 'text') return raw;
  if (type === 'date') return formatDate(raw);
  const n = toNumber(raw, type);
  if (Number.isNaN(n)) return raw;
  if (type === 'currency') return currency.format(n);
  if (type === 'percent') return percent.format(n);
  return nf.format(n);
}

/** Tổng các ô số của một cột (bỏ qua ô trống/không phải số). */
export function sumColumn(
  rows: { cells?: (string | undefined)[] }[],
  columnIndex: number,
  type: ColumnType,
): number {
  let sum = 0;
  for (const row of rows) {
    const n = toNumber(row?.cells?.[columnIndex], type);
    if (!Number.isNaN(n)) sum += n;
  }
  return sum;
}

export { nf as numberFormat };
