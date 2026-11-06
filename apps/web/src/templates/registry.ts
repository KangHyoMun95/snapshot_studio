import { excelSheetTemplate } from './excel-sheet';
import type { AnyTemplate } from './types';

/** Thêm template mới: tạo thư mục trong templates/ rồi thêm vào mảng này. */
export const templates: AnyTemplate[] = [excelSheetTemplate];

export function getTemplate(id: string): AnyTemplate | undefined {
  return templates.find((t) => t.id === id);
}
