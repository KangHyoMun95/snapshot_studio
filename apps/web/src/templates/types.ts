import type { ComponentType } from 'react';
import type { z } from 'zod';

/* -------------------------------------------------------------------------- */
/* Viewport                                                                    */
/* -------------------------------------------------------------------------- */

export interface Viewport {
  device: 'desktop' | 'mobile';
  width: number;
  /** 'auto' khi chiều cao phụ thuộc nội dung (vd số dòng). */
  height: number | 'auto';
}

/* -------------------------------------------------------------------------- */
/* Field config                                                                */
/* -------------------------------------------------------------------------- */

export interface SelectOption {
  label: string;
  value: string | number;
}

/**
 * Cấu hình riêng của từng loại ô nhập. Muốn thêm loại mới:
 *   1. `declare module '@/templates/types' { interface InputConfigMap { rating: {max?: number} } }`
 *   2. `registerInput('rating', { Control: RatingControl })` (xem components/template-form/registry.ts)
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

/* -------------------------------------------------------------------------- */
/* Template                                                                    */
/* -------------------------------------------------------------------------- */

export interface PreviewProps<TData> {
  data: TData;
}

export interface TemplateDefinition<TData> {
  id: string;
  name: string;
  description: string;
  /** Số nguyên, tăng khi schema thay đổi. */
  version: number;
  viewport: Viewport;
  schema: z.ZodType<TData, z.ZodTypeDef, unknown>;
  defaultValues: TData;
  fields: FieldConfig[];
  Preview: ComponentType<PreviewProps<TData>>;
  /** Chuyển dữ liệu preset cũ sang schema hiện tại. */
  migrate?: (oldData: unknown, fromVersion: number) => unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTemplate = TemplateDefinition<any>;

/** Helper để TypeScript suy ra TData từ schema và kiểm tra defaultValues/Preview khớp. */
export function defineTemplate<TData>(def: TemplateDefinition<TData>): TemplateDefinition<TData> {
  return def;
}
