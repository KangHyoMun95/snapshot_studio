import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type {
  CreatePresetDto,
  ListPresetsQuery,
  PresetResponse,
  UpdatePresetDto,
} from '@snapshot/shared';
import { Repository } from 'typeorm';
import { isUniqueViolation } from '../common/pg-errors';
import { Preset } from '../database/entities/preset.entity';

export function toPresetResponse(p: Preset): PresetResponse {
  return {
    id: p.id,
    templateId: p.templateId,
    templateVersion: p.templateVersion,
    name: p.name,
    data: p.data,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

const DUPLICATE_MESSAGE = 'Đã có mẫu trùng tên trong template này';

@Injectable()
export class PresetsService {
  constructor(@InjectRepository(Preset) private readonly presets: Repository<Preset>) {}

  async list(userId: string, query: ListPresetsQuery): Promise<PresetResponse[]> {
    const rows = await this.presets.find({
      where: { userId, ...(query.templateId ? { templateId: query.templateId } : {}) },
      order: { name: 'ASC' },
    });
    return rows.map(toPresetResponse);
  }

  async get(userId: string, id: string): Promise<PresetResponse> {
    return toPresetResponse(await this.findOwned(userId, id));
  }

  async create(userId: string, dto: CreatePresetDto): Promise<PresetResponse> {
    try {
      const saved = await this.presets.save(this.presets.create({ ...dto, userId }));
      return toPresetResponse(saved);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(DUPLICATE_MESSAGE);
      throw err;
    }
  }

  async update(userId: string, id: string, dto: UpdatePresetDto): Promise<PresetResponse> {
    const preset = await this.findOwned(userId, id);
    if (dto.name !== undefined) preset.name = dto.name;
    if (dto.data !== undefined) preset.data = dto.data;
    if (dto.templateVersion !== undefined) preset.templateVersion = dto.templateVersion;
    try {
      return toPresetResponse(await this.presets.save(preset));
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(DUPLICATE_MESSAGE);
      throw err;
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const preset = await this.findOwned(userId, id);
    await this.presets.remove(preset);
  }

  /** Luôn lọc theo userId; preset của người khác coi như không tồn tại (404). */
  private async findOwned(userId: string, id: string): Promise<Preset> {
    // id không phải UUID hợp lệ sẽ làm Postgres lỗi cú pháp -> coi là 404
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException('Không tìm thấy mẫu');
    }
    const preset = await this.presets.findOne({ where: { id, userId } });
    if (!preset) throw new NotFoundException('Không tìm thấy mẫu');
    return preset;
  }
}
