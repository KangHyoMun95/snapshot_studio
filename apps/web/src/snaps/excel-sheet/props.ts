/** Dữ liệu mà HTML snap cần. Thuần TypeScript — không phụ thuộc form hay zod. */
export interface ExcelColumn {
  title: string;
  width: number;
  align: 'left' | 'center' | 'right';
  type: 'text' | 'number' | 'currency' | 'percent' | 'date';
}

export interface ExcelRow {
  cells: string[];
  bold?: boolean;
  bg?: string;
}

export interface ExcelSnapData {
  fileName: string;
  sheetName: string;
  otherSheets: string;
  showFormulaBar: boolean;
  selectedCell: string;
  columns: ExcelColumn[];
  rows: ExcelRow[];
  showTotal: boolean;
  /** Chỉ số (0-based) các cột cần SUM. */
  totalColumns: number[];
}
