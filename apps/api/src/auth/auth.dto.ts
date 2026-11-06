import { loginSchema, registerSchema, userSchema } from '@snapshot/shared';
import { createZodDto } from 'nestjs-zod';

export class RegisterDtoClass extends createZodDto(registerSchema) {}
export class LoginDtoClass extends createZodDto(loginSchema) {}
export class UserResponseDto extends createZodDto(userSchema) {}
