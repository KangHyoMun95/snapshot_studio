import { defineForm } from '../types';
import { defaultValues } from './defaults';
import { fields } from './fields';
import { excelSheetSchema } from './schema';

export type { ExcelSheetData } from './schema';

export const excelSheetForm = defineForm({ schema: excelSheetSchema, defaultValues, fields });
