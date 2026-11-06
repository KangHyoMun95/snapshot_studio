import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { PresetResponse } from '@snapshot/shared';
import { AuthGuard, type AuthUser } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CreatePresetDtoClass,
  ListPresetsQueryDto,
  PresetResponseDto,
  UpdatePresetDtoClass,
} from './presets.dto';
import { PresetsService } from './presets.service';

@ApiTags('presets')
@ApiCookieAuth()
@UseGuards(AuthGuard)
@Controller('presets')
export class PresetsController {
  constructor(private readonly presets: PresetsService) {}

  @Get()
  @ApiOkResponse({ type: [PresetResponseDto] })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPresetsQueryDto,
  ): Promise<PresetResponse[]> {
    return this.presets.list(user.id, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: PresetResponseDto })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<PresetResponse> {
    return this.presets.get(user.id, id);
  }

  @Post()
  @ApiCreatedResponse({ type: PresetResponseDto })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePresetDtoClass,
  ): Promise<PresetResponse> {
    return this.presets.create(user.id, dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: PresetResponseDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePresetDtoClass,
  ): Promise<PresetResponse> {
    return this.presets.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    return this.presets.remove(user.id, id);
  }
}
