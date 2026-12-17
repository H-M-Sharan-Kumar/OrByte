import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { EnvelopeInterceptor, ErrorEnvelopeFilter, requestId, securityHeaders } from './common/http.js';
import { env } from './config.js';
import { tenant } from './prisma/client.js';

export async function createApp() {
  // bodyParser off: Better Auth needs the raw body; nestjs-better-auth re-adds parsers for other routes.
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: env.NODE_ENV === 'test' ? ['error'] : undefined });
  app.setGlobalPrefix('api/v1');
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use(requestId, securityHeaders, (_req: unknown, _res: unknown, next: () => void) => tenant.run({}, next));
  app.useGlobalFilters(new ErrorEnvelopeFilter());
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  app.enableShutdownHooks();
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const app = await createApp();
  await app.listen(env.PORT);
  Logger.log(`OrByte API listening on ${env.API_BASE_URL}/api/v1`, 'Bootstrap');
}
