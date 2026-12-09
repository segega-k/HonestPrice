import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { API_PREFIX, DOCS_PATH, configureApp } from './app.setup';

async function bootstrap() {
  const app = configureApp(await NestFactory.create(AppModule));
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`Backend listening on http://localhost:${port}/${API_PREFIX}`, 'Bootstrap');
  Logger.log(`API docs: http://localhost:${port}/${DOCS_PATH}`, 'Bootstrap');
}
bootstrap();
