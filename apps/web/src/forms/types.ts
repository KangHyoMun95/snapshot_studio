import type { z } from 'zod';

/* -------------------------------------------------------------------------- */

export interface SelectOption {
  label: string;
  value: string | number;
}

/**
 * Cấu hình riêng của từng loại ô nhập. Muốn thêm loại mới:
 *   1. `declare module '@/forms/types' { interface InputConfigMap { rating: {max?: number} } }`
 *   2. `registerInput('rating', { Control: RatingControl })` (xem components/template-form/registry.tsx)
 */
export interface InputConfigMap {
  text: { placeholder?: string; maxLength?: number };
  textarea: { placeholder?: string; rows?: number; maxLength?: number };
  number: { min?: number; max?: number; step?: number; precision?: number; suffix?: string };
  /** Giá trị lưu dạng chuỗi ISO `YYYY-MM-DD`. */
  date: { format?: string };
  select: {
    options: SelectOption[] | ((values: FormValues) => SelectOption[]);
    mode?: 'multiple';
    allowClear?: boolean;
  };
  /** Giá trị lưu dạng chuỗi hex, vd `#1677ff`. */
  color: object;
  checkbox: { variant?: 'switch' | 'checkbox' };
  /** Giá trị lưu dạng data URL (đọc ở client, không upload lên server). */
  image: { maxSizeKB?: number };
}

export type InputType = keyof InputConfigMap;
export type InputConfig = { [K in InputType]: { type: K } & InputConfigMap[K] }[InputType];

export type FormValues = Record<string, unknown>;

interface FieldBase {
  /** Tên key trong dữ liệu template (phẳng ở gốc; `group` chỉ để nhóm hiển thị). */
  name: string;
  label: string;
  help?: string;
  required?: boolean;
}

export type LeafField = FieldBase & InputConfig;

export interface GroupField {
  type: 'group';
  title: string;
  defaultOpen?: boolean;
  fields: FieldConfig[];
}

/** Cột của `table`. `name` là đường dẫn trong dòng, hỗ trợ chấm: `cells.2` -> row.cells[2]. */
export type TableColumn = { name: string; title: string; width?: number } & InputConfig;

export interface TableField extends FieldBase {
  type: 'table';
  /** Có thể là hàm của giá trị form để tạo cột động (vd số cột lấy từ field khác). */
  columns: TableColumn[] | ((values: FormValues) => TableColumn[]);
  /** Dòng mới khi thêm/dán. Mặc định `{}`. */
  newRow?: (values: FormValues) => Record<string, unknown>;
  minRows?: number;
  maxRows?: number;
  /** Cho phép dán TSV từ Excel/Google Sheets (mặc định true). */
  paste?: boolean;
}

export type FieldConfig = LeafField | GroupField | TableField;

/** Phần FORM của một template: schema, giá trị mặc định và cấu hình ô nhập (Antd). Không biết gì về HTML snap. */
export interface FormDefinition<TForm> {
  schema: z.ZodType<TForm, z.ZodTypeDef, unknown>;
  defaultValues: TForm;
  fields: FieldConfig[];
}

export function defineForm<TForm>(def: FormDefinition<TForm>): FormDefinition<TForm> {
  return def;
}
