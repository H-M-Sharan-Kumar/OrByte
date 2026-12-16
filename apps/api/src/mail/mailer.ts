import nodemailer from 'nodemailer';
import { env } from '../config.js';

// shortcut: direct SMTP send inside the request; move to the outbox/n8n delivery path in Phase 7.
// SMTP_HOST=console prints mail to the log (dev machines without Mailpit); refused in production.
const toConsole = env.SMTP_HOST === 'console';
if (toConsole && env.NODE_ENV === 'production') throw new Error('SMTP_HOST=console is not allowed in production');

const transport = toConsole
  ? nodemailer.createTransport({ jsonTransport: true })
  : nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });

export const mailer = {
  send: async (to: string, subject: string, text: string) => {
    const info = await transport.sendMail({ from: env.MAIL_FROM, to, subject, text });
    if (toConsole) console.log(`\n--- mail to ${to}: ${subject}\n${text}\n---`);
    return info;
  },
};
