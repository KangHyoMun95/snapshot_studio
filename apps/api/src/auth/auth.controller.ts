import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { UserResponse } from '@snapshot/shared';
import type { CookieOptions, Response } from 'express';
import { durationToMs, type Env } from '../config/env';
import { AUTH_COOKIE_NAME } from './auth.constants';
import { LoginDtoClass, RegisterDtoClass, UserResponseDto } from './auth.dto';
import { AuthGuard, type AuthUser } from './auth.guard';
import { AuthService } from './auth.service';
import { CurrentUser } from './current-user.decorator';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('register')
  @ApiOkResponse({ type: UserResponseDto })
  async register(
    @Body() dto: RegisterDtoClass,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserResponse> {
    const { user, token } = await this.auth.register(dto);
    res.cookie(AUTH_COOKIE_NAME, token, this.cookieOptions());
    return user;
  }

  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: UserResponseDto })
  async login(
    @Body() dto: LoginDtoClass,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserResponse> {
    const { user, token } = await this.auth.login(dto);
    res.cookie(AUTH_COOKIE_NAME, token, this.cookieOptions());
    return user;
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    const { maxAge: _maxAge, ...options } = this.cookieOptions();
    res.clearCookie(AUTH_COOKIE_NAME, options);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  @ApiCookieAuth()
  @ApiOkResponse({ type: UserResponseDto })
  me(@CurrentUser() user: AuthUser): Promise<UserResponse> {
    return this.auth.me(user.id);
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.get('NODE_ENV', { infer: true }) === 'production',
      path: '/',
      maxAge: durationToMs(this.config.get('JWT_EXPIRES_IN', { infer: true })),
    };
  }
}
