import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import type { LoginDto, RegisterDto, UserResponse } from '@snapshot/shared';
import * as argon2 from 'argon2';
import { Repository } from 'typeorm';
import { isUniqueViolation } from '../common/pg-errors';
import { User } from '../database/entities/user.entity';

export function toUserResponse(user: User): UserResponse {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<{ user: UserResponse; token: string }> {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.findOne({ where: { email } })) {
      throw new ConflictException('Email đã được đăng ký');
    }
    const passwordHash = await argon2.hash(dto.password);
    try {
      const user = await this.users.save(
        this.users.create({ email, passwordHash, name: dto.name }),
      );
      return { user: toUserResponse(user), token: await this.sign(user) };
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Email đã được đăng ký');
      throw err;
    }
  }

  async login(dto: LoginDto): Promise<{ user: UserResponse; token: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.users.findOne({ where: { email } });
    const ok = user ? await argon2.verify(user.passwordHash, dto.password) : false;
    if (!user || !ok) throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    return { user: toUserResponse(user), token: await this.sign(user) };
  }

  async me(userId: string): Promise<UserResponse> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Tài khoản không tồn tại');
    return toUserResponse(user);
  }

  private sign(user: User): Promise<string> {
    return this.jwt.signAsync({ sub: user.id });
  }
}
