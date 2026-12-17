import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { env } from '../config.js';
import { prisma } from '../prisma/client.js';
import { mailer } from '../mail/mailer.js';

/**
 * Faculty identity. Accounts are provisioned by an operator (no public signup, decision D3/D13);
 * faculty set their password through the reset-password link.
 */
export const auth = betterAuth({
  appName: 'OrByte',
  basePath: '/api/v1/auth',
  baseURL: env.API_BASE_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.TRUSTED_ORIGINS,
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  advanced: { database: { generateId: 'uuid' }, ipAddress: { trustedProxies: env.TRUSTED_PROXIES } },
  // On by default in production only (memory store, 100 requests / 10 s); password emails get a tighter limit.
  // shortcut: memory store is per process; move to Redis (secondary storage) when the API runs on more than one instance.
  rateLimit: { customRules: { '/request-password-reset': { window: 60, max: 3 }, '/sign-in/email': { window: 60, max: 10 } } },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 10,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user, token }) => {
      const link = `${env.WEB_APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
      await mailer.send(user.email, 'Set your OrByte password', `Use this link within 1 hour to set your password:\n${link}`);
    },
  },
  user: {
    additionalFields: {
      institutionId: { type: 'string', required: true, input: false },
      role: { type: 'string', required: false, defaultValue: 'FACULTY', input: false },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
});

export type AuthSession = typeof auth.$Infer.Session;
