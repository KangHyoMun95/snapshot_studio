import type { FieldConfig, FormValues, SelectOption, TableColumn } from '../types';
import { COLUMN_ALIGNS, COLUMN_TYPES, type ExcelColumn } from './schema';

const ALIGN_LABEL = { left: 'Trái', center: 'Giữa', right: 'Phải' } as const;
const TYPE_LABEL = {
  text: 'Văn bản',
  number: 'Số',
  currency: 'Tiền tệ',
  percent: 'Phần trăm',
  date: 'Ngày',
} as const;

const columnsOf = (values: FormValues): ExcelColumn[] =>
  Array.isArray(values.columns) ? (values.columns as ExcelColumn[]) : [];

/** Cột của bảng dữ liệu: số cột lấy theo cấu hình ở group "Cột". */
const dataColumns = (values: FormValues): TableColumn[] => [
  ...columnsOf(values).map((c, i): TableColumn => ({
    name: `cells.${i}`,
    title: c?.title || `Cột ${i + 1}`,
    width: Math.max(110, Math.min(c?.width ?? 140, 220)),
    type: 'text',
  })),
  { name: 'bold', title: 'In đậm', width: 80, type: 'checkbox', variant: 'checkbox' },
  { name: 'bg', title: 'Màu nền', width: 130, type: 'color' },
];

export const fields: FieldConfig[] = [
  {
    type: 'group',
    title: 'Cửa sổ',
    fields: [
      {
        type: 'text',
        name: 'fileName',
        label: 'Tên file',
        required: true,
        placeholder: 'bao-cao-thang.xlsx',
      },
      { type: 'text', name: 'sheetName', label: 'Sheet đang mở', required: true },
      {
        type: 'text',
        name: 'otherSheets',
        label: 'Các sheet khác',
        help: 'Phân tách bằng dấu phẩy',
        placeholder: 'Chi phí, Tổng hợp',
      },
      { type: 'checkbox', name: 'showFormulaBar', label: 'Hiện thanh công thức' },
      { type: 'text', name: 'selectedCell', label: 'Ô đang chọn', help: 'Vd B3', maxLength: 8 },
    ],
  },
  {
    type: 'group',
    title: 'Cột',
    fields: [
      {
        type: 'table',
        name: 'columns',
        label: 'Định nghĩa cột',
        minRows: 1,
        maxRows: 26,
        newRow: () => ({ title: '', width: 140, align: 'left', type: 'text' }),
        columns: [
          { name: 'title', title: 'Tiêu đề', width: 180, type: 'text' },
          {
            name: 'width',
            title: 'Rộng (px)',
            width: 110,
            type: 'number',
            min: 40,
            max: 800,
            step: 10,
          },
          {
            name: 'align',
            title: 'Căn lề',
            width: 110,
            type: 'select',
            options: COLUMN_ALIGNS.map((v) => ({ value: v, label: ALIGN_LABEL[v] })),
          },
          {
            name: 'type',
            title: 'Kiểu dữ liệu',
            width: 140,
            type: 'select',
            options: COLUMN_TYPES.map((v) => ({ value: v, label: TYPE_LABEL[v] })),
          },
        ],
      },
    ],
  },
  {
    type: 'group',
    title: 'Dữ liệu',
    fields: [
      {
        type: 'table',
        name: 'rows',
        label: 'Các dòng dữ liệu',
        maxRows: 500,
        newRow: () => ({ cells: [] }),
        columns: dataColumns,
      },
    ],
  },
  {
    type: 'group',
    title: 'Tổng',
    fields: [
      { type: 'checkbox', name: 'showTotal', label: 'Hiện dòng tổng' },
      {
        type: 'select',
        name: 'totalColumns',
        label: 'Cột cần SUM',
        mode: 'multiple',
        allowClear: true,
        options: (values): SelectOption[] =>
          columnsOf(values).map((c, i) => ({ value: i, label: c?.title || `Cột ${i + 1}` })),
      },
    ],
  },
];
