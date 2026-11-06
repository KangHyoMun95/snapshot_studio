import { describe, expect, it } from 'vitest';
import {
  PRESET_DATA_MAX_BYTES,
  createPresetSchema,
  registerSchema,
  updatePresetSchema,
} from './index';

describe('registerSchema', () => {
  it('chấp nhận dữ liệu hợp lệ', () => {
    expect(
      registerSchema.safeParse({ email: 'a@b.com', password: '12345678', name: 'An' }).success,
    ).toBe(true);
  });
  it('trả message tiếng Việt khi mật khẩu ngắn', () => {
    const r = registerSchema.safeParse({ email: 'a@b.com', password: '123', name: 'An' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toContain('Mật khẩu tối thiểu');
  });
});

describe('createPresetSchema', () => {
  const base = { templateId: 'excel-sheet', templateVersion: 1, name: 'Mẫu 1', data: { a: 1 } };
  it('chấp nhận preset hợp lệ', () => {
    expect(createPresetSchema.safeParse(base).success).toBe(true);
  });
  it('từ chối data không phải object', () => {
    expect(createPresetSchema.safeParse({ ...base, data: [1] }).success).toBe(false);
  });
  it('từ chối data vượt giới hạn', () => {
    const big = { s: 'x'.repeat(PRESET_DATA_MAX_BYTES + 1) };
    expect(createPresetSchema.safeParse({ ...base, data: big }).success).toBe(false);
  });
});

describe('updatePresetSchema', () => {
  it('từ chối body rỗng', () => {
    expect(updatePresetSchema.safeParse({}).success).toBe(false);
  });
});
