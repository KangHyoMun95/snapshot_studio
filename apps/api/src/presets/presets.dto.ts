import {
  createPresetSchema,
  listPresetsQuerySchema,
  presetSchema,
  updatePresetSchema,
} from '@snapshot/shared';
import { createZodDto } from 'nestjs-zod';

export class CreatePresetDtoClass extends createZodDto(createPresetSchema) {}
export class UpdatePresetDtoClass extends createZodDto(updatePresetSchema) {}
export class ListPresetsQueryDto extends createZodDto(listPresetsQuerySchema) {}
export class PresetResponseDto extends createZodDto(presetSchema) {}
