import { defineSnap } from '../types';
import { ExcelSheetPreview } from './Preview';
import type { ExcelSnapData } from './props';

export type { ExcelSnapData } from './props';

export const excelSheetSnap = defineSnap<ExcelSnapData>({
  viewport: { device: 'desktop', width: 1440, height: 900 },
  Component: ExcelSheetPreview,
});
