import { z } from 'zod';
import type { LeafField, LeafType, SelectOption } from './schema';

/**
 * Registry phía dữ liệu (thuần, không React): mỗi loại ô nhập có hàm `validate` và giá trị mặc định.
 * Phía giao diện (component Antd) đăng ký riêng trong `controls.tsx`.
 * Thêm loại mới: mở rộng `LEAF_TYPES` trong schema.ts, rồi gọi `registerKind` + `registerControl`.
 */
export interface FieldKind {
  /** Trả về thông báo lỗi, hoặc undefined nếu hợp lệ. Giá trị rỗng đã được xử lý trước (xem `buildLeafZod`). */
  validate(field: LeafField, value: unknown): string | undefined;
  /** Giá trị khởi tạo khi `default` không khai báo. */
  emptyValue?(field: LeafField): unknown;
  /** Câu "Vui lòng ..." khi required mà để trống. */
  requiredVerb?: string;
}

const kinds = new Map<string, FieldKind>();

export function registerKind(type: string, kind: FieldKind): void {
  kinds.set(type, kind);
}

export function getKind(type: string): FieldKind | undefined {
  return kinds.get(type);
}

export function normalizeOptions(options: LeafField['options']): SelectOption[] {
  return (options ?? []).map((o) => (typeof o === 'string' ? { label: o, value: o } : o));
}

export function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function fail(field: LeafField, fallback: string): string {
  return field.message ?? fallback;
}

function validateString(field: LeafField, value: unknown): string | undefined {
  if (typeof value !== 'string') return fail(field, `${field.label} không hợp lệ`);
  if (field.minLength !== undefined && value.length < field.minLength) {
    return fail(field, `${field.label} tối thiểu ${field.minLength} ký tự`);
  }
  if (field.maxLength !== undefined && value.length > field.maxLength) {
    return fail(field, `${field.label} tối đa ${field.maxLength} ký tự`);
  }
  if (field.pattern !== undefined && !new RegExp(field.pattern).test(value)) {
    return fail(field, `${field.label} không hợp lệ`);
  }
  return undefined;
}

const text: FieldKind = { validate: validateString, emptyValue: () => '', requiredVerb: 'nhập' };

registerKind('text', text);
registerKind('textarea', text);

registerKind('number', {
  requiredVerb: 'nhập',
  validate(field, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail(field, `${field.label} phải là số`);
    }
    if (field.min !== undefined && value < field.min) {
      return fail(field, `${field.label} tối thiểu ${field.min}`);
    }
    if (field.max !== undefined && value > field.max) {
      return fail(field, `${field.label} tối đa ${field.max}`);
    }
    return undefined;
  },
});

registerKind('date', {
  requiredVerb: 'chọn',
  validate(field, value) {
    const ok =
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
    return ok ? undefined : fail(field, `${field.label} không phải ngày hợp lệ`);
  },
});

registerKind('time', {
  requiredVerb: 'chọn',
  validate(field, value) {
    const ok = typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
    return ok ? undefined : fail(field, `${field.label} không phải giờ hợp lệ`);
  },
});

registerKind('select', {
  requiredVerb: 'chọn',
  emptyValue: (f) => (f.mode === 'multiple' ? [] : undefined),
  validate(field, value) {
    const allowed = new Set(normalizeOptions(field.options).map((o) => o.value));
    const values = field.mode === 'multiple' ? value : [value];
    if (!Array.isArray(values) || !values.every((v) => allowed.has(v as string | number))) {
      return fail(field, `${field.label} có giá trị không hợp lệ`);
    }
    return undefined;
  },
});

registerKind('color', {
  requiredVerb: 'chọn',
  validate: (field, value) =>
    typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value)
      ? undefined
      : fail(field, `${field.label} không phải mã màu hợp lệ`),
});

registerKind('checkbox', {
  emptyValue: () => false,
  validate: (field, value) =>
    typeof value === 'boolean' ? undefined : fail(field, `${field.label} không hợp lệ`),
});

registerKind('image', {
  requiredVerb: 'chọn',
  validate: (field, value) =>
    typeof value === 'string' && value.startsWith('data:image/')
      ? undefined
      : fail(field, `${field.label} phải là ảnh`),
});

/** Zod schema cho một ô nhập: bỏ qua ràng buộc khi để trống (trừ khi `required`). */
export function buildLeafZod(field: LeafField): z.ZodTypeAny {
  const kind = kinds.get(field.type);
  return z.unknown().superRefine((value, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (field.type === 'checkbox') {
      if (field.required && value !== true) {
        return issue(field.message ?? `Vui lòng chọn ${field.label}`);
      }
      if (value !== undefined && value !== null) {
        const msg = kind?.validate(field, value);
        if (msg) issue(msg);
      }
      return;
    }
    if (isEmpty(value)) {
      if (field.required) {
        issue(field.message ?? `Vui lòng ${kind?.requiredVerb ?? 'nhập'} ${field.label}`);
      }
      return;
    }
    if (!kind) return issue(`Loại field chưa đăng ký: ${field.type}`);
    const msg = kind.validate(field, value);
    if (msg) issue(msg);
  });
}

export function leafEmptyValue(field: LeafField): unknown {
  return getKind(field.type)?.emptyValue?.(field);
}

export type { LeafType };
