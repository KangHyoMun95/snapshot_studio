import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { applyFieldErrors, pathToName, zodErrorToFieldErrors } from './form-errors';

describe('pathToName', () => {
  it('đổi segment số thành number', () => {
    expect(pathToName('rows.3.cells.1')).toEqual(['rows', 3, 'cells', 1]);
  });
});

describe('zodErrorToFieldErrors', () => {
  it('gom lỗi theo đường dẫn', () => {
    const schema = z.object({
      a: z.string().min(2, 'ngắn'),
      rows: z.array(z.object({ n: z.number() })),
    });
    const r = schema.safeParse({ a: 'x', rows: [{ n: 'no' }] });
    expect(r.success).toBe(false);
    if (!r.success) {
      const fe = zodErrorToFieldErrors(r.error);
      expect(fe['a']).toEqual(['ngắn']);
      expect(Object.keys(fe)).toContain('rows.0.n');
    }
  });
});

describe('applyFieldErrors', () => {
  it('gọi form.setFields với name path đúng và trả về lỗi không khớp field', () => {
    const setFields = vi.fn();
    const form = { setFields } as never;
    const unmatched = applyFieldErrors(
      form,
      { email: ['sai'], 'rows.0.n': ['x'], _: ['chung'], lạ: ['??'] },
      new Set(['email', 'rows']),
    );
    expect(setFields).toHaveBeenCalledWith([
      { name: ['email'], errors: ['sai'] },
      { name: ['rows', 0, 'n'], errors: ['x'] },
    ]);
    expect(unmatched).toEqual(['chung', '??']);
  });
});
