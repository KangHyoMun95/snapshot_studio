import { describe, expect, it } from 'vitest';
import { looksLikeTable, parseTsv } from './tsv';

describe('parseTsv', () => {
  it('tách dòng và cột, bỏ xuống dòng cuối', () => {
    expect(parseTsv('a\tb\nc\td\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
  it('xử lý CRLF', () => {
    expect(parseTsv('a\tb\r\nc\td')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
  it('giữ ô rỗng', () => {
    expect(parseTsv('a\t\tc\n\t\t')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });
  it('ô trong dấu nháy chứa tab, xuống dòng và nháy kép', () => {
    expect(parseTsv('"x\ty"\t"l1\nl2"\t"say ""hi"""\n')).toEqual([['x\ty', 'l1\nl2', 'say "hi"']]);
  });
  it('20 dòng từ Google Sheets -> đúng 20 dòng', () => {
    const text = Array.from({ length: 20 }, (_, i) => `n${i}\t${i}`).join('\n') + '\n';
    expect(parseTsv(text)).toHaveLength(20);
  });
  it('chuỗi rỗng -> không có dòng', () => {
    expect(parseTsv('')).toEqual([]);
  });
});

describe('looksLikeTable', () => {
  it('một ô đơn -> false', () => expect(looksLikeTable('hello')).toBe(false));
  it('nhiều cột -> true', () => expect(looksLikeTable('a\tb')).toBe(true));
  it('nhiều dòng -> true', () => expect(looksLikeTable('a\nb')).toBe(true));
});
