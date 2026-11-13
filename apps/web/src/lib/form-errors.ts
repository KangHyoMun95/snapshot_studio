import type { FormInstance } from 'antd';
import type { ZodError, ZodTypeAny } from 'zod';

export type FieldErrors = Record<string, string[]>;
type NamePath = (string | number)[];

/** 'rows.3.cells.1' -> ['rows', 3, 'cells', 1] */
export function pathToName(path: string): NamePath {
  return path.split('.').map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg));
}

function isZodError(e: FieldErrors | ZodError): e is ZodError {
  return Array.isArray((e as ZodError).issues);
}

/** ZodError -> { 'a.b.0': [message] } (cùng hình dạng với `apiErrorSchema.fieldErrors`). */
export function zodErrorToFieldErrors(error: ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

/**
 * Gán lỗi vào đúng field của Antd Form. Dùng chung cho schema template (zod),
 * schema trong @snapshot/shared và `fieldErrors` trả về từ API.
 * Trả về các lỗi không gắn được vào field nào (key `_` hoặc field không có trong form).
 */
export function applyFieldErrors(
  form: FormInstance,
  errors: FieldErrors | ZodError,
  knownFields?: Set<string>,
): string[] {
  const record = isZodError(errors) ? zodErrorToFieldErrors(errors) : errors;
  const unmatched: string[] = [];
  const fields: { name: NamePath; errors: string[] }[] = [];
  for (const [key, messages] of Object.entries(record)) {
    const name = key === '_' ? null : pathToName(key);
    const root = name?.[0];
    if (!name || (knownFields && typeof root === 'string' && !knownFields.has(root))) {
      unmatched.push(...messages);
    } else {
      fields.push({ name, errors: messages });
    }
  }
  form.setFields(fields);
  return unmatched;
}

/** Rule Antd dùng một zod schema (vd `loginSchema.shape.email`) để validate từng ô. */
export function zodRule(schema: ZodTypeAny) {
  return {
    validator: async (_: unknown, value: unknown) => {
      const r = schema.safeParse(value);
      if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'Giá trị không hợp lệ');
    },
  };
}
