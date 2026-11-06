import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PRESET_DATA_MAX_BYTES } from '@snapshot/shared';
import cookieParser from 'cookie-parser';
import { dirname, join } from 'node:path';
import { patchNestJsSwagger } from 'nestjs-zod';
import type { Env } from './config/env';

/**
 * @nestjs/swagger >= 11.4 có `exports` chặn deep-import mà nestjs-zod dùng mặc định,
 * nên ta nạp SchemaObjectFactory bằng đường dẫn tuyệt đối rồi truyền vào patch.
 * Cùng một file với SwaggerModule dùng nên prototype được patch là đúng instance.
 */
function loadSchemaObjectFactory(): Parameters<typeof patchNestJsSwagger>[0] {
  const root = dirname(require.resolve('@nestjs/swagger/package.json'));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(join(root, 'dist/services/schema-object-factory.js')).SchemaObjectFactory;
}

/** Cấu hình dùng chung cho main.ts và e2e test. */
export function setupApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  // Chừa chỗ cho phần bọc ngoài của body; giới hạn chính xác do zod kiểm tra.
  (app as NestExpressApplication).useBodyParser('json', {
    limit: PRESET_DATA_MAX_BYTES + 64 * 1024,
  });
  app.use(cookieParser());
  app.enableCors({ origin: config.get('WEB_ORIGIN', { infer: true }), credentials: true });

  patchNestJsSwagger(loadSchemaObjectFactory());
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Snapshot Studio API')
      .setVersion('0.1.0')
      .addCookieAuth('access_token')
      .build(),
  );
  SwaggerModule.setup('docs', app, doc);
}
