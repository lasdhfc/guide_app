import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

export type LoginMessage = {
  email: string;
  code: string;
  expiresAt: string;
};

export type AuthOptions = {
  secret: Buffer;
  deliverCode: (message: LoginMessage) => Promise<void>;
};

export function authOptionsFromEnv(env: NodeJS.ProcessEnv): AuthOptions | undefined {
  const mode = env.GUIDE_MAIL_MODE;
  if (!mode) return undefined;
  const secret = env.GUIDE_AUTH_SECRET ?? '';
  if (!/^[a-fA-F0-9]{64}$/.test(secret)) {
    throw new Error('GUIDE_AUTH_SECRET must be a random 32-byte hex secret');
  }

  if (mode === 'local') {
    if (env.NODE_ENV === 'production' || !env.GUIDE_MAIL_OUTBOX) {
      throw new Error('Local email delivery requires a development outbox');
    }
    const directory = env.GUIDE_MAIL_OUTBOX;
    return {
      secret: Buffer.from(secret, 'hex'),
      deliverCode: async (message) => {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeFile(join(directory, `${randomUUID()}.json`), JSON.stringify(message), { mode: 0o600, flag: 'wx' });
      },
    };
  }

  if (mode !== 'smtp') throw new Error('GUIDE_MAIL_MODE must be local or smtp');
  const host = env.GUIDE_SMTP_HOST;
  const port = Number(env.GUIDE_SMTP_PORT ?? '587');
  const user = env.GUIDE_SMTP_USER;
  const pass = env.GUIDE_SMTP_PASSWORD;
  const from = env.GUIDE_MAIL_FROM;
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Configure GUIDE_SMTP_HOST, GUIDE_SMTP_PORT, GUIDE_SMTP_USER, GUIDE_SMTP_PASSWORD and GUIDE_MAIL_FROM');
  }
  const transporter = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user, pass }, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
  });
  return {
    secret: Buffer.from(secret, 'hex'),
    deliverCode: async ({ email, code }) => {
      await transporter.sendMail({
        from, to: email, subject: 'Код входа в путеводитель по Тюмени',
        text: `Ваш одноразовый код входа: ${code}. Код действует 10 минут.`,
      });
    },
  };
}
