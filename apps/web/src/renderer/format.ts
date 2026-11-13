export const FORMAT_KINDS = ['number', 'currency', 'percent', 'date', 'datetime', 'time'] as const;
export type FormatKind = (typeof FORMAT_KINDS)[number];

export function isFormatKind(v: string): v is FormatKind {
  return (FORMAT_KINDS as readonly string[]).includes(v);
}

/** Chuyển giá trị bất kỳ thành chuỗi hiển thị. null/undefined -> ''. */
export function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(toText).join(', ');
  if (typeof value === 'object') return '';
  return String(value);
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_ONLY = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDate(value: unknown, kind: 'date' | 'datetime' | 'time', locale: string): string {
  const raw = toText(value).trim();
  if (!raw) return '';

  const t = TIME_ONLY.exec(raw);
  if (t) return kind === 'date' ? raw : `${pad(Number(t[1]))}:${t[2]}`;

  const d = DATE_ONLY.exec(raw);
  if (d) {
    if (kind === 'time') return raw;
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]))));
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const opts: Intl.DateTimeFormatOptions = {};
  if (kind !== 'time') Object.assign(opts, { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (kind !== 'date') Object.assign(opts, { hour: '2-digit', minute: '2-digit', hour12: false });
  return new Intl.DateTimeFormat(locale, opts).format(date);
}

/** Định dạng theo `data-format`. Giá trị không hợp lệ được trả nguyên văn. */
export function formatValue(value: unknown, kind: FormatKind, locale = 'vi-VN'): string {
  if (value === null || value === undefined || value === '') return '';
  switch (kind) {
    case 'number': {
      const n = toNumber(value);
      return n === undefined ? toText(value) : new Intl.NumberFormat(locale).format(n);
    }
    case 'currency': {
      const n = toNumber(value);
      return n === undefined
        ? toText(value)
        : new Intl.NumberFormat(locale, { style: 'currency', currency: 'VND' }).format(n);
    }
    case 'percent': {
      const n = toNumber(value);
      return n === undefined
        ? toText(value)
        : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(n);
    }
    default:
      return formatDate(value, kind, locale);
  }
}
