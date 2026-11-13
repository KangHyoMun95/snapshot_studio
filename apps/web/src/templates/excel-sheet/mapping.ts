import type { ExcelSheetData } from '@/forms/excel-sheet';
import type { ExcelSnapData } from '@/snaps/excel-sheet';
import type { TemplateMapping } from '../types';

/**
 * Nối FORM -> HTML snap. Hiện tại hai bên cùng hình dạng nên là phép gán thẳng;
 * khi cần đổi tên field / tính toán thêm thì sửa ở đây.
 */
export const excelSheetMapping: TemplateMapping<ExcelSheetData, ExcelSnapData> = (form) => form;
