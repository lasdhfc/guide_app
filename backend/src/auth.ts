import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { ApiError } from './api-error.js';
import { inTransaction } from './db.js';

type User = { id: string; email: string; createdAt: Date };
const deriveKey = promisify(pbkdf2);
const dummySalt = Buffer.alloc(16);
function normalizeEmail(email: string) { return email.trim().toLowerCase(); }
function hashPassword(password: string, salt: Buffer) { return deriveKey(password, salt, 600_000, 32, 'sha256'); }
function tokenDigest(token: string) { return createHash('sha256').update(token).digest('hex'); }
function readToken(authorization: string | undefined) {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if (!token) throw new ApiError(401, 'Authorization required');
  return token;
}

export class AuthService {
  constructor(private readonly db: Pool) {}

  private async createSession(client: PoolClient, user: User) {
    const token = randomBytes(32).toString('base64url');
    await client.query('DELETE FROM sessions WHERE expires_at <= now()');
    const inserted = await client.query<{ expiresAt: Date }>(`
      INSERT INTO sessions (token_digest, user_id, expires_at)
      VALUES ($1, $2, now() + interval '30 days') RETURNING expires_at AS "expiresAt"
    `, [tokenDigest(token), user.id]);
    return { user, accessToken: token, expiresAt: inserted.rows[0].expiresAt };
  }

  async register(email: string, password: string) {
    const salt = randomBytes(16);
    const hash = await hashPassword(password, salt);
    return inTransaction(this.db, async client => {
      const account = await client.query<User>(`
        INSERT INTO users (email, password_salt, password_hash) VALUES ($1, $2, $3)
        ON CONFLICT (email) DO NOTHING RETURNING id, email, created_at AS "createdAt"
      `, [normalizeEmail(email), salt, hash]);
      if (!account.rows[0]) throw new ApiError(409, 'Account already exists');
      return this.createSession(client, account.rows[0]);
    });
  }

  async login(email: string, password: string) {
    const account = await this.db.query<User & { salt: Buffer | null; hash: Buffer | null }>(`
      SELECT id, email, created_at AS "createdAt", password_salt AS salt, password_hash AS hash
      FROM users WHERE email = $1
    `, [normalizeEmail(email)]);
    const saved = account.rows[0];
    const hash = await hashPassword(password, saved?.salt ?? dummySalt);
    if (!saved?.hash || !timingSafeEqual(hash, saved.hash)) throw new ApiError(401, 'Invalid email or password');
    const user = { id: saved.id, email: saved.email, createdAt: saved.createdAt };
    return inTransaction(this.db, client => this.createSession(client, user));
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
