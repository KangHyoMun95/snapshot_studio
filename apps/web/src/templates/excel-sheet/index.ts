import { excelSheetForm } from '@/forms/excel-sheet';
import { excelSheetSnap } from '@/snaps/excel-sheet';
import { defineTemplate } from '../types';
import { excelSheetMapping } from './mapping';

export const excelSheetTemplate = defineTemplate({
  id: 'excel-sheet',
  name: 'Bảng tính (Excel)',
  description: 'Ảnh chụp màn hình PC của một bảng tính kiểu Excel.',
  version: 1,
  form: excelSheetForm,
  snap: excelSheetSnap,
  mapping: excelSheetMapping,
});
