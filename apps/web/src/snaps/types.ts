import type { FormDefinition } from '@/form-builder/schema';

/** Một snap đã ghép cặp: form JSON (đã validate) + URL của template được serve từ `public/snaps/`. */
export interface SnapEntry {
  form: FormDefinition;
  /** `/snaps/<id>/index.html?v=<hash nội dung thư mục>` */
  templateUrl: string;
}
