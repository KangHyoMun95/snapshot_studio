import { z } from 'zod';
import {
  NAME_MAX_LENGTH,
  PRESET_DATA_MAX_BYTES,
  TEMPLATE_ID_MAX_LENGTH,
} from '../common/constants';
import { utf8ByteLength } from '../common/utf8';

const nameField = z
  .string({ required_error: 'Vui lòng nhập tên mẫu' })
  .trim()
  .min(1, 'Vui lòng nhập tên mẫu')
  .max(NAME_MAX_LENGTH, `Tên mẫu tối đa ${NAME_MAX_LENGTH} ký tự`);

const templateIdField = z
  .string({ required_error: 'Thiếu mã template' })
  .min(1, 'Thiếu mã template')
  .max(TEMPLATE_ID_MAX_LENGTH, `Mã template tối đa ${TEMPLATE_ID_MAX_LENGTH} ký tự`)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Mã template không hợp lệ');

const templateVersionField = z
  .number({ required_error: 'Thiếu phiên bản template' })
  .int('Phiên bản template phải là số nguyên')
  .min(1, 'Phiên bản template phải >= 1');

/** Dữ liệu form: object JSON, không vượt PRESET_DATA_MAX_BYTES. Cấu trúc do template quyết định. */
const dataField = z
  .record(z.string(), z.unknown(), {
    required_error: 'Thiếu dữ liệu mẫu',
    invalid_type_error: 'Dữ liệu mẫu phải là một object JSON',
  })
  .refine((data) => utf8ByteLength(JSON.stringify(data)) <= PRESET_DATA_MAX_BYTES, {
    message: `Dữ liệu mẫu vượt quá ${PRESET_DATA_MAX_BYTES / 1024 / 1024}MB`,
  });

export const createPresetSchema = z.object({
  templateId: templateIdField,
  templateVersion: templateVersionField,
  name: nameField,
  data: dataField,
});
export type CreatePresetDto = z.infer<typeof createPresetSchema>;

export const updatePresetSchema = z
  .object({
    templateVersion: templateVersionField.optional(),
    name: nameField.optional(),
    data: dataField.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Cần ít nhất một trường để cập nhật',
  });
export type UpdatePresetDto = z.infer<typeof updatePresetSchema>;

export const listPresetsQuerySchema = z.object({
  templateId: templateIdField.optional(),
});
export type ListPresetsQuery = z.infer<typeof listPresetsQuerySchema>;

export const presetSchema = z.object({
  id: z.string().uuid(),
  templateId: z.string(),
  templateVersion: z.number().int(),
  name: z.string(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type PresetResponse = z.infer<typeof presetSchema>;
