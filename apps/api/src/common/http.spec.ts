import { ArgumentsHost, BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { ErrorEnvelopeFilter, ZodPipe, rateLimiter } from './http.js';

function host(id = 'req-12345678') {
  const res = { statusCode: 0, body: undefined as unknown, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  const h = { switchToHttp: () => ({ getRequest: () => ({ id }), getResponse: () => res }) } as unknown as ArgumentsHost;
  return { h, res };
}

describe('ErrorEnvelopeFilter', () => {
  it('maps HttpException to the API error envelope', () => {
    const { h, res } = host();
    new ErrorEnvelopeFilter().catch(new NotFoundException('Student not found'), h);
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Student not found', details: [], requestId: 'req-12345678' } });
  });

  it('hides internals of unexpected errors', () => {
    const { h, res } = host();
    new ErrorEnvelopeFilter().catch(new Error('relation "users" does not exist'), h);
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('relation');
    expect((res.body as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
  });
});

describe('ZodPipe', () => {
  const pipe = new ZodPipe(z.object({ usn: z.string().regex(/^\d{3}$/) }).strict());

  it('returns parsed data', () => {
    expect(pipe.transform({ usn: '006' })).toEqual({ usn: '006' });
  });

  it('rejects with field-level details', () => {
    try {
      pipe.transform({ usn: 6, extra: true });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const details = ((e as BadRequestException).getResponse() as { details: { path: string }[] }).details;
      expect(details.map((d) => d.path)).toContain('usn');
    }
  });
});

describe('rateLimiter', () => {
  it('allows max calls per window per key, then resets', () => {
    const allow = rateLimiter(2, 1000);
    expect([allow('a', 0), allow('a', 10), allow('a', 20), allow('b', 20)]).toEqual([true, true, false, true]);
    expect(allow('a', 1000)).toBe(true);
  });
});
