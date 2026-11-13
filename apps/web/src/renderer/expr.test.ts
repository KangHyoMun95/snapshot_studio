import { describe, expect, it } from 'vitest';
import { analyzeExpr, applyComputed, evaluateExpr, ExprError, parseExpr } from './expr';

const data = {
  a: 4,
  b: 2,
  name: 'An',
  rows: [
    { qty: 2, price: 10 },
    { qty: 3, price: 5 },
  ],
  nums: [1, 2, 3, 4],
};

describe('expr: số học', () => {
  it.each([
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['a / b', 2],
    ['a % 3', 1],
    ['-a + 10', 6],
    ['a / 0', 0],
    ['a > b', true],
    ['a == 4', true],
    ['a != 4', false],
  ])('%s = %s', (src, expected) => {
    expect(evaluateExpr(src, data)).toBe(expected);
  });

  it('nối chuỗi', () => {
    expect(evaluateExpr("'Xin chào ' + name", data)).toBe('Xin chào An');
  });
});

describe('expr: hàm', () => {
  it.each([
    ["sum(rows, 'qty * price')", 35],
    ["avg(rows, 'qty * price')", 17.5],
    ['sum(nums)', 10],
    ['avg(nums)', 2.5],
    ['count(rows)', 2],
    ['count(missing)', 0],
    ['max(a, b, 10)', 10],
    ['min(a, b)', 2],
    ['round(2.567, 1)', 2.6],
    ['abs(-3)', 3],
  ])('%s = %s', (src, expected) => {
    expect(evaluateExpr(src, data)).toBe(expected);
  });
});

describe('expr: an toàn', () => {
  it.each(['alert(1)', 'a +', '(1', '1 $ 2', "'abc", 'process.exit()'])('từ chối %s', (src) => {
    expect(() => parseExpr(src)).toThrow(ExprError);
  });

  it('không truy cập prototype', () => {
    expect(evaluateExpr('constructor.name', {})).toBe(0);
    expect(evaluateExpr('__proto__', {})).toBe(0);
  });
});

describe('expr: phân tích & computed', () => {
  it('analyzeExpr trả tham chiếu gốc và tham chiếu theo phần tử', () => {
    expect(analyzeExpr("sum(rows, 'qty * price') + tax")).toEqual({
      refs: ['rows', 'tax'],
      itemRefs: [{ arrayPath: 'rows', refs: ['qty', 'price'] }],
    });
  });

  it('applyComputed tính tuần tự, lỗi -> null', () => {
    const out = applyComputed(data, [
      { name: 'total', expr: "sum(rows, 'qty * price')" },
      { name: 'vat', expr: 'total * 0.1' },
      { name: 'bad', expr: 'foo(' },
    ]);
    expect(out.total).toBe(35);
    expect(out.vat).toBeCloseTo(3.5);
    expect(out.bad).toBeNull();
    expect(data).not.toHaveProperty('total');
  });
});
