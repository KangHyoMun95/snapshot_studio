import { describe, expect, it } from 'vitest';
import { colLetter, formatCell, parseAddress, parseNumber, sumColumn, toNumber } from './format';

// Intl dùng NBSP/NNBSP giữa số và ký hiệu; chuẩn hóa để so sánh
const NBSP = new RegExp('[' + String.fromCharCode(0xa0, 0x202f) + ']', 'g');
const norm = (s: string) => s.replace(NBSP, ' ');

describe('colLetter', () => {
  it('A..Z, AA', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(colLetter)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
    ]);
  });
});

describe('parseAddress', () => {
  it('đọc địa chỉ ô', () => {
    expect(parseAddress('B3')).toEqual({ col: 1, row: 3 });
    expect(parseAddress('aa10')).toEqual({ col: 26, row: 10 });
    expect(parseAddress('3B')).toBeNull();
    expect(parseAddress('')).toBeNull();
  });
});

describe('parseNumber', () => {
  it.each([
    ['1234', 1234],
    ['1234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.234.567', 1234567],
    ['12,5', 12.5],
    ['-7', -7],
    ['185.000 ₫', 185000],
  ])('%s -> %s', (raw, expected) => expect(parseNumber(raw)).toBe(expected));
  it('không phải số -> NaN', () => {
    expect(parseNumber('abc')).toBeNaN();
    expect(parseNumber('')).toBeNaN();
    expect(parseNumber(undefined)).toBeNaN();
  });
});

describe('formatCell', () => {
  it('number theo vi-VN', () => expect(formatCell('1234567.5', 'number')).toBe('1.234.567,5'));
  it('currency VND', () => expect(norm(formatCell('185000', 'currency'))).toBe('185.000 ₫'));
  it('percent từ phân số và từ chuỗi %', () => {
    expect(norm(formatCell('0.42', 'percent'))).toBe('42%');
    expect(norm(formatCell('42%', 'percent'))).toBe('42%');
  });
  it('date ISO và dd/mm/yyyy', () => {
    expect(formatCell('2026-03-07', 'date')).toBe('07/03/2026');
    expect(formatCell('7/3/2026', 'date')).toBe('07/03/2026');
  });
  it('text và giá trị không hiểu được giữ nguyên, rỗng -> rỗng', () => {
    expect(formatCell('Cà phê', 'text')).toBe('Cà phê');
    expect(formatCell('n/a', 'currency')).toBe('n/a');
    expect(formatCell('', 'number')).toBe('');
  });
});

describe('sumColumn / toNumber', () => {
  it('cộng các ô số, bỏ qua ô không phải số', () => {
    const rows = [
      { cells: ['a', '10'] },
      { cells: ['b', '2,5'] },
      { cells: ['c', 'x'] },
      { cells: ['d'] },
    ];
    expect(sumColumn(rows, 1, 'number')).toBe(12.5);
  });
  it('percent "50%" -> 0.5', () => expect(toNumber('50%', 'percent')).toBe(0.5));
});
