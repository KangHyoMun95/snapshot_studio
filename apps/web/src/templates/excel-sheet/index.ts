import { defineTemplate } from '../types';
import { defaultValues } from './defaults';
import { fields } from './fields';
import { ExcelSheetPreview } from './Preview';
import { excelSheetSchema } from './schema';

export const excelSheetTemplate = defineTemplate({
  id: 'excel-sheet',
  name: 'Bảng tính (Excel)',
  description: 'Ảnh chụp màn hình PC của một bảng tính kiểu Excel.',
  version: 1,
  viewport: { device: 'desktop', width: 1440, height: 900 },
  schema: excelSheetSchema,
  defaultValues,
  fields,
  Preview: ExcelSheetPreview,
});
