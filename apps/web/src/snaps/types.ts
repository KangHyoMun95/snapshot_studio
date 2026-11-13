import type { FormDefinition } from '@/form-builder/schema';

/** Một snap đã ghép cặp: form JSON (đã validate) + nội dung template HTML. */
export interface SnapEntry {
  form: FormDefinition;
  html: string;
}
