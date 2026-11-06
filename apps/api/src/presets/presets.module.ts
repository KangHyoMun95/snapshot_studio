import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Preset } from '../database/entities/preset.entity';
import { PresetsController } from './presets.controller';
import { PresetsService } from './presets.service';

@Module({
  imports: [TypeOrmModule.forFeature([Preset]), AuthModule],
  controllers: [PresetsController],
  providers: [PresetsService],
})
export class PresetsModule {}
