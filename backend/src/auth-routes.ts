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
  const sessionSchema = {
    type: 'object', required: ['user', 'accessToken', 'expiresAt'],
    properties: { user: userSchema, accessToken: { type: 'string' }, expiresAt: { type: 'string', format: 'date-time' } },
  };
  app.post<{ Body: { email: string; password: string } }>('/api/v1/auth/register', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    schema: {
      summary: 'Создать учётную запись по электронной почте и паролю',
      body: { type: 'object', required: ['email', 'password'], properties: {
        email: emailSchema, password: { type: 'string', minLength: 15, maxLength: 128 },
      } },
      response: { 201: sessionSchema, 400: errorSchema, 409: errorSchema, 429: errorSchema },
    },
  }, async (request, reply) => reply.code(201).send(await auth.register(request.body.email, request.body.password)));

  app.post<{ Body: { email: string; password: string } }>('/api/v1/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    schema: {
      summary: 'Войти по электронной почте и паролю',
      body: { type: 'object', required: ['email', 'password'], properties: {
        email: emailSchema, password: { type: 'string', minLength: 1, maxLength: 128 },
      } },
      response: { 200: sessionSchema, 400: errorSchema, 401: errorSchema, 429: errorSchema },
    },
  }, request => auth.login(request.body.email, request.body.password));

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
