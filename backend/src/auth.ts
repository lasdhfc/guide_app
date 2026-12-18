import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { ApiError } from './api-error.js';
import { inTransaction } from './db.js';
import type { AuthOptions } from './mail.js';

type User = { id: string; email: string; createdAt: Date };
const invalidCode = 'Invalid or expired code';
const codeLifetimeSeconds = 600;
const resendDelaySeconds = 60;
const maxAttempts = 5;

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function codeDigest(secret: Buffer, email: string, nonce: string, code: string) {
  return createHmac('sha256', secret).update(email).update('\0').update(nonce).update('\0').update(code).digest();
}

function tokenDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function readToken(authorization: string | undefined) {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if (!token) throw new ApiError(401, 'Authorization required');
  return token;
}

export class AuthService {
  constructor(private readonly db: Pool, private readonly options?: AuthOptions) {}

  private configured() {
    if (!this.options) throw new ApiError(503, 'Email login is unavailable');
    return this.options;
  }

  async requestCode(email: string) {
    const options = this.configured();
    email = normalizeEmail(email);
    const code = randomInt(0, 1000000).toString().padStart(6, '0');
    const nonce = randomBytes(16).toString('hex');
    const digest = codeDigest(options.secret, email, nonce, code).toString('hex');

    await this.db.query("DELETE FROM email_login_codes WHERE requested_at < now() - interval '1 day'");
    const issued = await this.db.query<{ expiresAt: Date }>(`
      INSERT INTO email_login_codes (email, nonce, code_digest, expires_at)
      VALUES ($1, $2, $3, now() + $4 * interval '1 second')
      ON CONFLICT (email) DO UPDATE SET
        nonce = EXCLUDED.nonce, code_digest = EXCLUDED.code_digest,
        requested_at = now(), expires_at = EXCLUDED.expires_at, attempts = 0
      WHERE email_login_codes.requested_at <= now() - $5 * interval '1 second'
      RETURNING expires_at AS "expiresAt"
    `, [email, nonce, digest, codeLifetimeSeconds, resendDelaySeconds]);
    if (!issued.rows[0]) throw new ApiError(429, 'Please wait before requesting another code');

    try {
      await options.deliverCode({ email, code, expiresAt: issued.rows[0].expiresAt.toISOString() });
    } catch {
      await this.db.query('UPDATE email_login_codes SET expires_at = now() WHERE email = $1 AND nonce = $2', [email, nonce]);
      throw new ApiError(503, 'Could not deliver the login code');
    }
    return { expiresInSeconds: codeLifetimeSeconds, retryAfterSeconds: resendDelaySeconds };
  }

  async verifyCode(email: string, code: string) {
    const options = this.configured();
    email = normalizeEmail(email);

    const session = await inTransaction(this.db, async client => {
      const current = await client.query<{ nonce: string; codeDigest: string; valid: boolean; attempts: number }>(`
        SELECT nonce, code_digest AS "codeDigest", expires_at > clock_timestamp() AS valid, attempts
        FROM email_login_codes WHERE email = $1 FOR UPDATE
      `, [email]);
      const saved = current.rows[0];
      if (!saved || !saved.valid || saved.attempts >= maxAttempts) return null;

      const expected = codeDigest(options.secret, email, saved.nonce, code);
      if (!timingSafeEqual(Buffer.from(saved.codeDigest, 'hex'), expected)) {
        await client.query('UPDATE email_login_codes SET attempts = attempts + 1 WHERE email = $1', [email]);
        return null;
      }

      await client.query('UPDATE email_login_codes SET expires_at = now() WHERE email = $1', [email]);
      const account = await client.query<User>(`
        INSERT INTO users (email) VALUES ($1)
        ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
        RETURNING id, email, created_at AS "createdAt"
      `, [email]);
      const user = account.rows[0];
      const token = randomBytes(32).toString('base64url');
      await client.query('DELETE FROM sessions WHERE expires_at <= now()');
      const inserted = await client.query<{ expiresAt: Date }>(`
        INSERT INTO sessions (token_digest, user_id, expires_at)
        VALUES ($1, $2, now() + interval '30 days')
        RETURNING expires_at AS "expiresAt"
      `, [tokenDigest(token), user.id]);
      return { user, accessToken: token, expiresAt: inserted.rows[0].expiresAt };
    });

    if (!session) throw new ApiError(401, invalidCode);
    return session;
  }

  async user(authorization: string | undefined): Promise<User> {
    const result = await this.db.query<User>(`
      SELECT u.id, u.email, u.created_at AS "createdAt"
      FROM sessions AS s JOIN users AS u ON u.id = s.user_id
      WHERE s.token_digest = $1 AND s.expires_at > now()
    `, [tokenDigest(readToken(authorization))]);
    if (!result.rows[0]) throw new ApiError(401, 'Session expired or invalid');
    return result.rows[0];
  }

  async logout(authorization: string | undefined) {
    await this.db.query('DELETE FROM sessions WHERE token_digest = $1', [tokenDigest(readToken(authorization))]);
  }
}
