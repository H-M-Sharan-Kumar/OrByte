import { loadEnv } from './config.js';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  API_BASE_URL: 'http://localhost:3000',
  WEB_APP_URL: 'http://localhost:3001',
  TRUSTED_ORIGINS: 'http://localhost:3001, http://localhost:3002',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  MAIL_FROM: 'OrByte <no-reply@orbyte.local>',
};

describe('loadEnv', () => {
  it('parses a valid environment', () => {
    const env = loadEnv(valid);
    expect(env.TRUSTED_ORIGINS).toEqual(['http://localhost:3001', 'http://localhost:3002']);
    expect(env.SMTP_PORT).toBe(1025);
  });

  it('refuses to boot with a short auth secret', () => {
    expect(() => loadEnv({ ...valid, BETTER_AUTH_SECRET: 'short' })).toThrow(/BETTER_AUTH_SECRET/);
  });
});
