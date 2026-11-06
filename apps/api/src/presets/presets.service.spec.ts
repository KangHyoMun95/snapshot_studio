import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueryFailedError, type Repository } from 'typeorm';
import type { Preset } from '../database/entities/preset.entity';
import { PresetsService } from './presets.service';

const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

function makePreset(over: Partial<Preset> = {}): Preset {
  return {
    id: ID,
    userId: USER,
    templateId: 'excel-sheet',
    templateVersion: 1,
    name: 'Mẫu 1',
    data: { a: 1 },
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    ...over,
  } as Preset;
}

function uniqueError(): QueryFailedError {
  const err = new QueryFailedError('insert', [], new Error('dup'));
  (err as unknown as { driverError: { code: string } }).driverError = { code: '23505' };
  return err;
}

describe('PresetsService', () => {
  let repo: {
    find: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
    remove: jest.Mock;
  };
  let service: PresetsService;

  beforeEach(() => {
    repo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(async (x: Preset) => makePreset(x)),
      create: jest.fn((x: unknown) => x),
      remove: jest.fn(),
    };
    service = new PresetsService(repo as unknown as Repository<Preset>);
  });

  it('list: luôn lọc theo userId (và templateId nếu có)', async () => {
    repo.find.mockResolvedValue([makePreset()]);
    const res = await service.list(USER, { templateId: 'excel-sheet' });
    expect(repo.find).toHaveBeenCalledWith({
      where: { userId: USER, templateId: 'excel-sheet' },
      order: { name: 'ASC' },
    });
    expect(res[0]!.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('get: tìm theo cả id và userId; không thấy -> 404', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.get(USER, ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: ID, userId: USER } });
  });

  it('get: id không phải UUID -> 404 mà không truy vấn DB', async () => {
    await expect(service.get(USER, 'abc')).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('create: gắn userId của người dùng hiện tại', async () => {
    await service.create(USER, {
      templateId: 'excel-sheet',
      templateVersion: 1,
      name: 'M',
      data: {},
    });
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }));
  });

  it('create: trùng tên -> 409', async () => {
    repo.save.mockRejectedValue(uniqueError());
    await expect(
      service.create(USER, { templateId: 'excel-sheet', templateVersion: 1, name: 'M', data: {} }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('update: trùng tên -> 409', async () => {
    repo.findOne.mockResolvedValue(makePreset());
    repo.save.mockRejectedValue(uniqueError());
    await expect(service.update(USER, ID, { name: 'Khác' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('remove: preset của người khác -> 404, không xóa', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.remove(USER, ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.remove).not.toHaveBeenCalled();
  });
});
