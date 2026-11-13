import { z } from 'zod';

export const COLUMN_ALIGNS = ['left', 'center', 'right'] as const;
export const COLUMN_TYPES = ['text', 'number', 'currency', 'percent', 'date'] as const;

export const columnSchema = z.object({
  title: z.string().max(100, 'Tiêu đề cột tối đa 100 ký tự'),
  width: z
    .number({ required_error: 'Nhập độ rộng', invalid_type_error: 'Nhập độ rộng' })
    .int('Độ rộng phải là số nguyên')
    .min(40, 'Độ rộng tối thiểu 40px')
    .max(800, 'Độ rộng tối đa 800px'),
  align: z.enum(COLUMN_ALIGNS),
  type: z.enum(COLUMN_TYPES),
});

export const rowSchema = z.object({
  cells: z.array(z.string().optional().default('')).default([]),
  bold: z.boolean().optional(),
  bg: z.string().optional(),
});

export const excelSheetSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập tên file')
    .max(120, 'Tên file tối đa 120 ký tự'),
  sheetName: z
    .string()
    .trim()
    .min(1, 'Vui lòng nhập tên sheet')
    .max(31, 'Tên sheet tối đa 31 ký tự'),
  otherSheets: z.string().max(300, 'Tối đa 300 ký tự'),
  showFormulaBar: z.boolean(),
  selectedCell: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{1,2}[1-9]\d{0,4}$/, 'Ô không hợp lệ (vd B3)'),
  columns: z.array(columnSchema).min(1, 'Cần ít nhất 1 cột').max(26, 'Tối đa 26 cột (A–Z)'),
  rows: z.array(rowSchema).max(500, 'Tối đa 500 dòng'),
  showTotal: z.boolean(),
  /** Chỉ số (0-based) các cột cần SUM. */
  totalColumns: z.array(z.number().int().min(0)),
});

export type ExcelSheetData = z.infer<typeof excelSheetSchema>;
export type ExcelColumn = z.infer<typeof columnSchema>;
export type ExcelRow = z.infer<typeof rowSchema>;
