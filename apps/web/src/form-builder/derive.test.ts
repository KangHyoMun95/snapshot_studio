import { describe, expect, it } from 'vitest';
import { buildDefaults, buildRules, buildZod, dataFields, newRowDefaults } from './derive';
import { formDefinitionSchema, type FormDefinition, type TableField } from './schema';

const raw = {
  id: 'demo',
  name: 'Demo',
  device: 'desktop',
  viewport: { width: 1440, height: 900 },
  version: 1,
  fields: [
    {
      type: 'group',
      label: 'Cửa sổ',
      fields: [
        {
          type: 'text',
          name: 'fileName',
          label: 'Tên file',
          required: true,
          default: 'a.xlsx',
          maxLength: 10,
        },
        { type: 'checkbox', name: 'showBar', label: 'Hiện', default: true },
        { type: 'number', name: 'tax', label: 'Thuế', min: 0, max: 100 },
        { type: 'select', name: 'kind', label: 'Loại', options: ['a', 'b'] },
        { type: 'text', name: 'code', label: 'Mã', pattern: '^[A-Z]+$', message: 'Chỉ chữ in hoa' },
      ],
    },
    {
      type: 'object',
      name: 'customer',
      label: 'Khách',
      fields: [{ type: 'text', name: 'name', label: 'Tên', required: true }],
    },
    {
      type: 'table',
      name: 'rows',
      label: 'Dữ liệu',
      minRows: 1,
      maxRows: 3,
      columns: [
        { type: 'text', name: 'product', label: 'SP', required: true },
        { type: 'number', name: 'qty', label: 'SL', min: 0, default: 1 },
      ],
      default: [{ product: 'A', qty: 2 }],
    },
  ],
} satisfies Record<string, unknown>;

const def: FormDefinition = formDefinitionSchema.parse(raw);

describe('FormDefinition schema', () => {
  it('parse form hợp lệ', () => {
    expect(def.fields).toHaveLength(3);
  });

  it('báo lỗi đúng chỗ, không phải "Invalid input"', () => {
    const bad = structuredClone(raw) as { fields: { fields: { type: string }[] }[] };
    bad.fields[0]!.fields[0]!.type = 'foo';
    const r = formDefinitionSchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('fields');
  });

  it('từ chối select thiếu options, trùng tên, pattern sai, id sai', () => {
    const clone = () =>
      structuredClone(raw) as { id: string; fields: { fields: Record<string, unknown>[] }[] };
    const a = clone();
    a.fields[0]!.fields[3]!.options = [];
    const b = clone();
    b.fields[0]!.fields[1]!.name = 'fileName';
    const c = clone();
    c.fields[0]!.fields[4]!.pattern = '([';
    const d = clone();
    d.id = 'Bad_ID';
    for (const x of [a, b, c, d]) expect(formDefinitionSchema.safeParse(x).success).toBe(false);
  });
});

describe('buildDefaults', () => {
  it('lấy default, group không tạo cấp lồng, object lồng, table có default', () => {
    expect(buildDefaults(def.fields)).toEqual({
      fileName: 'a.xlsx',
      showBar: true,
      code: '',
      customer: { name: '' },
      rows: [{ product: 'A', qty: 2 }],
    });
  });

  it('newRowDefaults dùng default của cột', () => {
    const table = dataFields(def.fields).find((f) => f.type === 'table') as TableField;
    expect(newRowDefaults(table)).toEqual({ product: '', qty: 1 });
  });
});

describe('buildZod', () => {
  const schema = buildZod(def.fields);
  const ok = buildDefaults(def.fields);
  const valid = { ...ok, customer: { name: 'An' } };

  it('dữ liệu hợp lệ', () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  const msg = (data: unknown) =>
    schema.safeParse(data).error?.issues.map((i) => [i.path.join('.'), i.message]);

  it('required / maxLength / pattern + message tùy chỉnh', () => {
    expect(msg({ ...valid, fileName: '' })).toEqual([['fileName', 'Vui lòng nhập Tên file']]);
    expect(msg({ ...valid, fileName: 'x'.repeat(11) })).toEqual([
      ['fileName', 'Tên file tối đa 10 ký tự'],
    ]);
    expect(msg({ ...valid, code: 'ab' })).toEqual([['code', 'Chỉ chữ in hoa']]);
  });

  it('bỏ qua ràng buộc khi để trống không bắt buộc; number min/max', () => {
    expect(schema.safeParse({ ...valid, tax: undefined }).success).toBe(true);
    expect(msg({ ...valid, tax: 101 })).toEqual([['tax', 'Thuế tối đa 100']]);
    expect(msg({ ...valid, tax: -1 })).toEqual([['tax', 'Thuế tối thiểu 0']]);
  });

  it('select chỉ nhận giá trị trong options', () => {
    expect(schema.safeParse({ ...valid, kind: 'a' }).success).toBe(true);
    expect(schema.safeParse({ ...valid, kind: 'z' }).success).toBe(false);
  });

  it('object lồng và table: path, minRows, maxRows, lỗi từng ô', () => {
    expect(msg({ ...valid, customer: { name: '' } })).toEqual([
      ['customer.name', 'Vui lòng nhập Tên'],
    ]);
    expect(msg({ ...valid, rows: [] })).toEqual([['rows', 'Dữ liệu cần ít nhất 1 dòng']]);
    expect(msg({ ...valid, rows: Array.from({ length: 4 }, () => ({ product: 'x' })) })).toEqual([
      ['rows', 'Dữ liệu tối đa 3 dòng'],
    ]);
    expect(msg({ ...valid, rows: [{ product: '', qty: -2 }] })).toEqual([
      ['rows.0.product', 'Vui lòng nhập SP'],
      ['rows.0.qty', 'SL tối thiểu 0'],
    ]);
  });
});

describe('buildRules', () => {
  it('rule Antd dùng cùng schema', async () => {
    const f = dataFields(def.fields)[0]!;
    const [rule] = buildRules(f);
    await expect(rule!.validator({}, '')).rejects.toThrow('Vui lòng nhập Tên file');
    await expect(rule!.validator({}, 'ok')).resolves.toBeUndefined();
  });
});
