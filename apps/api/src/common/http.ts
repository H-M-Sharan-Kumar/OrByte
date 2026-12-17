import {
  ArgumentsHost, BadRequestException, CallHandler, Catch, ExceptionFilter, ExecutionContext,
  HttpException, HttpStatus, Injectable, Logger, NestInterceptor, PipeTransform, StreamableFile,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { map } from 'rxjs';
import type { ZodType } from 'zod';

/** API_SPEC §1: every response carries a request id. Reuses an incoming X-Request-Id if it looks sane. */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header('x-request-id');
  const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  (req as Request & { id: string }).id = id;
  res.setHeader('x-request-id', id);
  next();
}

/** API responses are data, never pages: no sniffing, framing or caching of personal data. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('cache-control', 'no-store');
  next();
}

/**
 * Fixed-window counter: true while `key` has made fewer than `max` calls in the current window.
 * shortcut: in-memory, per process; move to Redis when the API runs on more than one instance.
 */
export function rateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { start: number; count: number }>();
  return (key: string, now = Date.now()) => {
    const h = hits.get(key);
    if (!h || now - h.start >= windowMs) {
      hits.set(key, { start: now, count: 1 });
      return true;
    }
    h.count += 1;
    return h.count <= max;
  };
}

const reqId = (req: Request) => (req as Request & { id?: string }).id ?? 'unknown';

const CODES: Record<number, string> = {
  400: 'VALIDATION_ERROR', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'CONFLICT', 422: 'VALIDATION_ERROR', 429: 'RATE_LIMITED',
};

/** API_SPEC §1 error envelope. Never leaks stack traces, SQL or provider responses. */
@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    const requestIdValue = reqId(req);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as { message?: unknown; details?: unknown[] } | string;
      const message = typeof body === 'string' ? body : typeof body.message === 'string' ? body.message : exception.message;
      const details = typeof body === 'object' && Array.isArray(body.details) ? body.details : [];
      return res.status(status).json({ error: { code: CODES[status] ?? 'ERROR', message, details, requestId: requestIdValue } });
    }

    this.log.error(`[${requestIdValue}] ${exception instanceof Error ? exception.stack : String(exception)}`);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be processed.', details: [], requestId: requestIdValue },
    });
  }
}

/** Wraps controller results as { data, meta: { requestId } } (API_SPEC §1). */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const id = reqId(ctx.switchToHttp().getRequest<Request>());
    // File downloads are streamed as-is, not wrapped.
    return next.handle().pipe(map((data) => (data instanceof StreamableFile ? data : { data, meta: { requestId: id } })));
  }
}

/** Zod is the single validation source (decision D9). */
export class ZodPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'The request could not be processed.',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return parsed.data;
  }
}
