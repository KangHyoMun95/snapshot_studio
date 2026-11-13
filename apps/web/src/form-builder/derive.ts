import { z } from 'zod';
import { buildLeafZod, leafEmptyValue } from './registry';
import type { DataField, FormDefinition, FormField, LeafField, TableField } from './schema';

/** Duỗi `group` (chỉ để nhóm hiển thị) ra danh sách field có khóa trong dữ liệu. */
export function dataFields(fields: FormField[]): DataField[] {
  return fields.flatMap((f) => (f.type === 'group' ? dataFields(f.fields) : [f]));
}

export function leafDefault(field: LeafField): unknown {
  return field.default !== undefined ? field.default : leafEmptyValue(field);
}

/** Dòng mới cho table: lấy `default` của từng cột. */
export function newRowDefaults(table: TableField): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const c of table.columns) {
    const v = leafDefault(c);
    if (v !== undefined) row[c.name] = v;
  }
  return row;
}

export function buildDefaults(fields: FormField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of dataFields(fields)) {
    if (f.type === 'object') out[f.name] = buildDefaults(f.fields);
    else if (f.type === 'table') out[f.name] = structuredClone(f.default ?? []);
    else {
      const v = leafDefault(f);
      if (v !== undefined) out[f.name] = structuredClone(v);
    }
  }
  return out;
}

export function buildFieldZod(field: DataField): z.ZodTypeAny {
  if (field.type === 'object') return buildZod(field.fields);
  if (field.type === 'table') {
    const row = z.object(Object.fromEntries(field.columns.map((c) => [c.name, buildLeafZod(c)])));
    let arr = z.array(row, { invalid_type_error: `${field.label} không hợp lệ` });
    if (field.minRows !== undefined) {
      arr = arr.min(field.minRows, `${field.label} cần ít nhất ${field.minRows} dòng`);
    }
    if (field.maxRows !== undefined) {
      arr = arr.max(field.maxRows, `${field.label} tối đa ${field.maxRows} dòng`);
    }
    return arr;
  }
  return buildLeafZod(field);
}

/** Zod schema dữ liệu của cả form, dùng khi lưu / nạp preset. */
export function buildZod(fields: FormField[]): z.ZodObject<Record<string, z.ZodTypeAny>> {
  return z.object(Object.fromEntries(dataFields(fields).map((f) => [f.name, buildFieldZod(f)])));
}

export function buildFormZod(def: FormDefinition): z.ZodObject<Record<string, z.ZodTypeAny>> {
  return buildZod(def.fields);
}

/** Quy tắc Antd cho một field: dùng chính zod schema nên khớp với lúc lưu/nạp. */
export function buildRules(
  field: DataField,
): { validator: (_: unknown, v: unknown) => Promise<void> }[] {
  const schema = buildFieldZod(field);
  return [
    {
      validator: async (_rule, value) => {
        const r = schema.safeParse(value);
        if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'Giá trị không hợp lệ');
      },
    },
  ];
}
