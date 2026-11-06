import type { ExcelSheetData } from './schema';

export const defaultValues: ExcelSheetData = {
  fileName: 'bao-cao-thang.xlsx',
  sheetName: 'Doanh thu',
  otherSheets: 'Chi phí, Tổng hợp',
  showFormulaBar: true,
  selectedCell: 'B3',
  columns: [
    { title: 'Sản phẩm', width: 240, align: 'left', type: 'text' },
    { title: 'Số lượng', width: 120, align: 'right', type: 'number' },
    { title: 'Đơn giá', width: 150, align: 'right', type: 'currency' },
    { title: 'Thành tiền', width: 170, align: 'right', type: 'currency' },
    { title: 'Tỷ lệ', width: 100, align: 'right', type: 'percent' },
  ],
  rows: [
    { cells: ['Cà phê rang xay 500g', '120', '185000', '22200000', '0.42'] },
    { cells: ['Trà ô long hộp 250g', '85', '240000', '20400000', '0.38'] },
    { cells: ['Bình giữ nhiệt 600ml', '40', '320000', '12800000', '0.2'], bold: true },
  ],
  showTotal: true,
  totalColumns: [1, 3],
};
