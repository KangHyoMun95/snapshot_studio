import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/* FormDefinition: cấu trúc của `snaps/forms/<snap-id>.json`                   */
/* -------------------------------------------------------------------------- */

export const LEAF_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'time',
  'select',
  'color',
  'checkbox',
  'image',
] as const;
export type LeafType = (typeof LEAF_TYPES)[number];

const identifier = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Tên field chỉ gồm chữ, số, "_" và không bắt đầu bằng số');

const optionSchema = z.union([
  z.string(),
  z.object({ label: z.string(), value: z.union([z.string(), z.number()]) }),
]);

const validationShape = {
  required: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  minLength: z.number().int().min(0).optional(),
  maxLength: z.number().int().min(0).optional(),
  /** Biểu thức chính quy (không kèm dấu /). */
  pattern: z.string().optional(),
  /** Thông báo lỗi tùy chỉnh, dùng cho mọi ràng buộc của field. */
  message: z.string().optional(),
};

export const leafFieldSchema = z
  .object({
    type: z.enum(LEAF_TYPES),
    name: identifier,
    label: z.string(),
    help: z.string().optional(),
    placeholder: z.string().optional(),
    default: z.unknown().optional(),
    ...validationShape,
    /** select */
    options: z.array(optionSchema).optional(),
    mode: z.literal('multiple').optional(),
    /** textarea */
    rows: z.number().int().min(1).max(20).optional(),
    /** number */
    step: z.number().optional(),
    precision: z.number().int().min(0).max(10).optional(),
    suffix: z.string().optional(),
    /** Độ rộng cột (px) khi nằm trong `table`. */
    width: z.number().int().min(40).max(800).optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.type === 'select' && (!f.options || f.options.length === 0)) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'select cần `options`' });
    }
    if (f.pattern !== undefined) {
      try {
        new RegExp(f.pattern);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['pattern'], message: 'pattern không hợp lệ' });
      }
    }
  });

export type LeafField = z.infer<typeof leafFieldSchema>;
export type SelectOption = { label: string; value: string | number };

export interface GroupField {
  type: 'group';
  label: string;
  defaultOpen?: boolean;
  fields: FormField[];
}

export interface ObjectField {
  type: 'object';
  name: string;
  label: string;
  help?: string;
  fields: FormField[];
}

export interface TableField {
  type: 'table';
  name: string;
  label: string;
  help?: string;
  columns: LeafField[];
  minRows?: number;
  maxRows?: number;
  default?: Record<string, unknown>[];
  /** Cho phép dán TSV từ Excel/Google Sheets (mặc định true). */
  paste?: boolean;
}

export type FormField = LeafField | GroupField | ObjectField | TableField;
/** Field tạo ra một khóa trong dữ liệu (group chỉ để nhóm hiển thị). */
export type DataField = LeafField | ObjectField | TableField;

const groupSchema: z.ZodType<GroupField> = z
  .object({
    type: z.literal('group'),
    label: z.string(),
    defaultOpen: z.boolean().optional(),
    fields: z.lazy(() => z.array(fieldSchema)),
  })
  .strict();

const objectSchema: z.ZodType<ObjectField> = z
  .object({
    type: z.literal('object'),
    name: identifier,
    label: z.string(),
    help: z.string().optional(),
    fields: z.lazy(() => z.array(fieldSchema)),
  })
  .strict();

const tableSchema: z.ZodType<TableField> = z
  .object({
    type: z.literal('table'),
    name: identifier,
    label: z.string(),
    help: z.string().optional(),
    columns: z.array(leafFieldSchema).min(1, 'table cần ít nhất 1 cột'),
    minRows: z.number().int().min(0).optional(),
    maxRows: z.number().int().min(1).optional(),
    default: z.array(z.record(z.unknown())).optional(),
    paste: z.boolean().optional(),
  })
  .strict()
  .superRefine((t, ctx) => {
    const seen = new Set<string>();
    t.columns.forEach((c, i) => {
      if (seen.has(c.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns', i, 'name'],
          message: `Trùng tên cột "${c.name}"`,
        });
      }
      seen.add(c.name);
    });
  });

/** Chọn schema theo `type` để thông báo lỗi chỉ ra đúng chỗ (thay vì "Invalid input" của union). */
const fieldSchema: z.ZodType<FormField> = z.any().superRefine((value, ctx) => {
  const type = (value as { type?: unknown } | null)?.type;
  const schema =
    type === 'group'
      ? groupSchema
      : type === 'object'
        ? objectSchema
        : type === 'table'
          ? tableSchema
          : leafFieldSchema;
  const result = schema.safeParse(value);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    }
  }
}) as z.ZodType<FormField>;

export const computedSchema = z
  .object({
    name: identifier,
    /** Biểu thức an toàn, vd `sum(rows, 'qty * price')`. */
    expr: z.string().min(1),
  })
  .strict();
export type ComputedDef = z.infer<typeof computedSchema>;

/** Vị trí của snap trong menu: `path` là các nhóm cha nằm giữa PC/Mobile và snap. */
export const menuSchema = z
  .object({
    path: z.array(z.string().trim().min(1, 'Tên nhóm không được rỗng')).max(5).optional(),
    /** Thứ tự trong cùng cấp (nhỏ trước), mặc định 0; cùng order thì theo tên. */
    order: z.number().finite().optional(),
    /** Tên icon trong @ant-design/icons, vd "TableOutlined". */
    icon: z.string().min(1).optional(),
  })
  .strict();
export type MenuDef = z.infer<typeof menuSchema>;

export const formDefinitionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'id chỉ gồm chữ thường, số và dấu "-"'),
    name: z.string().min(1),
    description: z.string().default(''),
    device: z.enum(['desktop', 'mobile']),
    viewport: z.object({
      width: z.number().int().min(100).max(4000),
      /** `"auto"` khi chiều cao phụ thuộc nội dung. */
      height: z.union([z.number().int().min(100).max(8000), z.literal('auto')]),
    }),
    version: z.number().int().min(1),
    fields: z.array(fieldSchema).min(1),
    computed: z.array(computedSchema).optional(),
    menu: menuSchema.optional(),
  })
  .strict()
  .superRefine((def, ctx) => {
    const names = new Set<string>();
    const dup = (n: string, path: (string | number)[]) => {
      if (names.has(n)) {
        ctx.addIssue({ code: 'custom', path, message: `Trùng tên "${n}" ở cùng cấp dữ liệu` });
      }
      names.add(n);
    };
    const visit = (fields: FormField[], path: (string | number)[], top: boolean) => {
      const local = top ? names : new Set<string>();
      fields.forEach((f, i) => {
        const p = [...path, i];
        if (f.type === 'group') return visit(f.fields, [...p, 'fields'], top);
        if (top) dup(f.name, [...p, 'name']);
        else {
          if (local.has(f.name)) {
            ctx.addIssue({
              code: 'custom',
              path: [...p, 'name'],
              message: `Trùng tên "${f.name}" trong object`,
            });
          }
          local.add(f.name);
        }
        if (f.type === 'object') visit(f.fields, [...p, 'fields'], false);
      });
    };
    visit(def.fields, ['fields'], true);
    def.computed?.forEach((c, i) => dup(c.name, ['computed', i, 'name']));
  });

export type FormDefinition = z.infer<typeof formDefinitionSchema>;
