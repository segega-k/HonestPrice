import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import { CONTRACT_VERSION } from '../../shared/contract';

export const API_PREFIX = 'api/v1';
export const DOCS_PATH = 'api/docs';

/** Global app configuration shared by main.ts and the e2e tests. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix(API_PREFIX);
  app.enableCors({ origin: process.env.CORS_ORIGIN?.split(',') ?? true });
  // behind a reverse proxy the client IP (used by rate limiting) comes from X-Forwarded-For
  if (process.env.TRUST_PROXY) {
    (app as NestExpressApplication).set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  }
  // gzip JSON responses (GET /geo/roads is ~1.5 MB raw)
  app.use(compression());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  const config = new DocumentBuilder()
    .setTitle('HonestPrice API')
    .setDescription('Оценка стоимости продажи квартир и домов в Ташкенте. Контракт: shared/contract.ts')
    .setVersion(CONTRACT_VERSION)
    .build();
  SwaggerModule.setup(DOCS_PATH, app, () => SwaggerModule.createDocument(app, config));
  return app;
}

function parseTrustProxy(v: string): boolean | number | string {
  if (v === 'true') return true;
  if (v === 'false') return false;
  return /^\d+$/.test(v) ? Number(v) : v;
}
