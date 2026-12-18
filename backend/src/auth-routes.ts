import type { FastifyInstance } from 'fastify';
import type { AuthService } from './auth.js';
import { errorSchema, uuid } from './schemas.js';

const emailSchema = { type: 'string', format: 'email', maxLength: 254 };
const userSchema = {
  type: 'object',
  required: ['id', 'email', 'createdAt'],
  properties: { id: uuid, email: emailSchema, createdAt: { type: 'string', format: 'date-time' } },
};
export const bearerSecurity = [{ bearerAuth: [] }];

export function registerAuthRoutes(app: FastifyInstance, auth: AuthService) {
  app.post<{ Body: { email: string } }>('/api/v1/auth/code', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    schema: {
      summary: 'Запросить одноразовый код входа по почте',
      body: { type: 'object', required: ['email'], properties: { email: emailSchema } },
      response: {
        202: {
          type: 'object', required: ['expiresInSeconds', 'retryAfterSeconds'],
          properties: { expiresInSeconds: { type: 'integer' }, retryAfterSeconds: { type: 'integer' } },
        },
        400: errorSchema, 429: errorSchema, 503: errorSchema,
      },
    },
  }, async (request, reply) => reply.code(202).send(await auth.requestCode(request.body.email)));

  app.post<{ Body: { email: string; code: string } }>('/api/v1/auth/verify', {
    config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
    schema: {
      summary: 'Подтвердить код и войти или создать учётную запись',
      body: {
        type: 'object', required: ['email', 'code'],
        properties: { email: emailSchema, code: { type: 'string', pattern: '^[0-9]{6}$' } },
      },
      response: {
        200: {
          type: 'object', required: ['user', 'accessToken', 'expiresAt'],
          properties: { user: userSchema, accessToken: { type: 'string' }, expiresAt: { type: 'string', format: 'date-time' } },
        },
        400: errorSchema, 401: errorSchema, 429: errorSchema, 503: errorSchema,
      },
    },
  }, request => auth.verifyCode(request.body.email, request.body.code));

  app.get('/api/v1/auth/me', {
    schema: { summary: 'Проверить сессию', security: bearerSecurity, response: { 200: userSchema, 401: errorSchema } },
  }, request => auth.user(request.headers.authorization));

  app.post('/api/v1/auth/logout', {
    schema: { summary: 'Завершить текущую сессию', security: bearerSecurity, response: { 204: { type: 'null' }, 401: errorSchema } },
  }, async (request, reply) => {
    await auth.logout(request.headers.authorization);
    return reply.code(204).send();
  });
}
