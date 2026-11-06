import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { Repository } from 'typeorm';
import * as argon2 from 'argon2';
import type { User } from '../database/entities/user.entity';
import { AuthService } from './auth.service';

function makeUser(over: Partial<User> = {}): User {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'a@b.com',
    passwordHash: 'hash',
    name: 'An',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  } as User;
}

describe('AuthService', () => {
  let repo: { findOne: jest.Mock; save: jest.Mock; create: jest.Mock };
  let jwt: { signAsync: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    repo = { findOne: jest.fn(), save: jest.fn(), create: jest.fn((x: unknown) => x) };
    jwt = { signAsync: jest.fn().mockResolvedValue('token') };
    service = new AuthService(repo as unknown as Repository<User>, jwt as unknown as JwtService);
  });

  it('register: lowercase email, hash mật khẩu, không trả passwordHash', async () => {
    repo.findOne.mockResolvedValue(null);
    repo.save.mockImplementation(async (u: Partial<User>) => makeUser(u));
    const { user, token } = await service.register({
      email: ' A@B.com ',
      password: 'secret123',
      name: 'An',
    });
    expect(token).toBe('token');
    expect(user.email).toBe('a@b.com');
    expect(user).not.toHaveProperty('passwordHash');
    const saved = repo.save.mock.calls[0]![0] as User;
    expect(saved.passwordHash).not.toBe('secret123');
    expect(await argon2.verify(saved.passwordHash, 'secret123')).toBe(true);
  });

  it('register: email đã tồn tại -> 409', async () => {
    repo.findOne.mockResolvedValue(makeUser());
    await expect(
      service.register({ email: 'a@b.com', password: 'secret123', name: 'An' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('login: đúng mật khẩu', async () => {
    const passwordHash = await argon2.hash('secret123');
    repo.findOne.mockResolvedValue(makeUser({ passwordHash }));
    const res = await service.login({ email: 'A@b.com', password: 'secret123' });
    expect(res.user.email).toBe('a@b.com');
    expect(repo.findOne).toHaveBeenCalledWith({ where: { email: 'a@b.com' } });
  });

  it('login: sai mật khẩu hoặc không có user -> 401', async () => {
    repo.findOne.mockResolvedValue(makeUser({ passwordHash: await argon2.hash('other-pass') }));
    await expect(service.login({ email: 'a@b.com', password: 'wrong' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    repo.findOne.mockResolvedValue(null);
    await expect(service.login({ email: 'x@b.com', password: 'x' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
