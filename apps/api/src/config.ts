import { z } from 'zod';

// Local dev: load .env from the working directory if present (never overrides real env); deployments set env directly.
try {
  process.loadEnvFile();
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
}

const csv = z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));
// An empty line in .env (KEY=) means not set.
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  API_BASE_URL: z.string().url(),
  WEB_APP_URL: z.string().url(),
  TRUSTED_ORIGINS: csv,
  // Reverse proxies in front of the API (the web server's /api/v1 rewrite, a load balancer), so rate limits see the real client IP.
  TRUSTED_PROXIES: optional(csv),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().min(1),
  // n8n (WORKFLOWS_N8N.md). Without the webhook URL the outbox relay stays off; without the token the internal API answers 404.
  N8N_EVENTS_WEBHOOK_URL: optional(z.string().url()),
  N8N_SIGNING_SECRET: optional(z.string().min(32, 'N8N_SIGNING_SECRET must be at least 32 characters')),
  N8N_SERVICE_TOKEN: optional(z.string().min(32, 'N8N_SERVICE_TOKEN must be at least 32 characters')),
  // AI Studio (D10). Without the key the AI steps answer 503; the base URLs let tests point at a local stand-in.
  GEMINI_API_KEY: optional(z.string().min(10)),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com'),
  OPENALEX_BASE_URL: z.string().url().default('https://api.openalex.org'),
})
  .refine((e) => e.NODE_ENV !== 'production' || (e.API_BASE_URL.startsWith('https://') && e.WEB_APP_URL.startsWith('https://')), { message: 'API_BASE_URL and WEB_APP_URL must use https in production', path: ['API_BASE_URL'] })
  .refine((e) => !e.N8N_EVENTS_WEBHOOK_URL || e.N8N_SIGNING_SECRET, { message: 'N8N_SIGNING_SECRET is required when N8N_EVENTS_WEBHOOK_URL is set', path: ['N8N_SIGNING_SECRET'] });

export type Env = z.infer<typeof envSchema>;

/** Validates the environment once at boot; the process must not start half-configured. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
