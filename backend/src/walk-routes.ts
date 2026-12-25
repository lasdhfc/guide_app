import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { AuthService } from './auth.js';
import { bearerSecurity } from './auth-routes.js';
import type { GraphHopper } from './graphhopper.js';
import { errorSchema, nullableText, pointSchema, previewSchema, startAtSchema, uuid } from './schemas.js';
import { walkHistory, createWalk, currentWalk, finishWalk, getPassport, getWalk, startWalk, updateVisit, updateWalk, type WalkPlan } from './walk-storage.js';

const startSourceSchema = { type: 'string', enum: ['gps', 'map'] };
const budgetSchema = { type: 'integer', minimum: 1, maximum: 720 };
const versionSchema = { type: 'integer', minimum: 1 };
const visitVersionSchema = { type: 'integer', minimum: 0 };
const timestampSchema = { type: 'string', format: 'date-time' };
const nullableTimestamp = { ...timestampSchema, nullable: true };
const planProperties = {
  start: pointSchema,
  startSource: startSourceSchema,
  placeIds: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: uuid },
  timeBudgetMinutes: budgetSchema,
  startAt: startAtSchema,
};
const planRequired = ['start', 'startSource', 'placeIds'];
const walkParams = { type: 'object', required: ['id'], properties: { id: uuid } };
const stopSchema = {
  type: 'object',
  required: ['placeId', 'position', 'visitedAt', 'visitVersion'],
  properties: { placeId: uuid, position: { type: 'integer' }, visitedAt: nullableTimestamp, visitVersion: visitVersionSchema },
};
const walkSchema = {
  type: 'object',
  required: [
    'id', 'status', 'start', 'startSource', 'timeBudgetMinutes', 'planVersion', 'route',
    'createdAt', 'updatedAt', 'startedAt', 'completedAt', 'stops', 'visitedCount', 'totalStops', 'elapsedSeconds',
  ],
  properties: {
    id: uuid,
    status: { type: 'string', enum: ['draft', 'active', 'completed'] },
    start: pointSchema,
    startSource: startSourceSchema,
    timeBudgetMinutes: { ...budgetSchema, nullable: true },
    planVersion: versionSchema,
    route: previewSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    startedAt: nullableTimestamp,
    completedAt: nullableTimestamp,
    stops: { type: 'array', items: stopSchema },
    visitedCount: { type: 'integer', minimum: 0 },
    totalStops: { type: 'integer', minimum: 0 },
    elapsedSeconds: { type: 'integer', minimum: 0, nullable: true },
  },
};
const walkErrors = { 400: errorSchema, 401: errorSchema, 404: errorSchema, 409: errorSchema, 422: errorSchema, 503: errorSchema };
const passportSchema = {
  type: 'array',
  items: {
    type: 'object', required: ['placeId', 'name', 'summary', 'imageKey', 'imageUrl', 'firstVisitedAt', 'timeZone'],
    properties: {
      placeId: uuid, name: { type: 'string' }, summary: { type: 'string' },
      imageKey: nullableText, imageUrl: nullableText, firstVisitedAt: timestampSchema, timeZone: { type: 'string' },
    },
  },
};

export function registerWalkRoutes(app: FastifyInstance, db: Pool, router: GraphHopper, auth: AuthService) {
  app.post<{ Body: WalkPlan & { id?: string } }>('/api/v1/walks', {
    schema: {
      summary: 'Рассчитать и сохранить черновик прогулки',
      security: bearerSecurity,
      body: { type: 'object', required: planRequired, properties: { ...planProperties, id: uuid } },
      response: { 200: walkSchema, ...walkErrors },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return createWalk(db, router, user.id, request.body);
  });

  app.get('/api/v1/walks/current', {
    schema: {
      summary: 'Получить текущую активную прогулку или последний черновик',
      security: bearerSecurity,
      response: { 200: { ...walkSchema, nullable: true }, 401: errorSchema },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return currentWalk(db, user.id);
  });

  app.get<{ Params: { id: string } }>('/api/v1/walks/:id', {
    schema: {
      summary: 'Получить свою прогулку и её прогресс',
      security: bearerSecurity, params: walkParams,
      response: { 200: walkSchema, 401: errorSchema, 404: errorSchema },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return getWalk(db, user.id, request.params.id);
  });

  app.put<{ Params: { id: string }; Body: WalkPlan & { planVersion: number } }>('/api/v1/walks/:id/plan', {
    schema: {
      summary: 'Изменить черновик и пересчитать маршрут',
      security: bearerSecurity, params: walkParams,
      body: { type: 'object', required: [...planRequired, 'planVersion'], properties: { ...planProperties, planVersion: versionSchema } },
      response: { 200: walkSchema, ...walkErrors },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return updateWalk(db, router, user.id, request.params.id, request.body);
  });

  app.post<{ Params: { id: string }; Body: { planVersion: number } }>('/api/v1/walks/:id/start', {
    schema: {
      summary: 'Начать рассчитанную прогулку',
      security: bearerSecurity, params: walkParams,
      body: { type: 'object', required: ['planVersion'], properties: { planVersion: versionSchema } },
      response: { 200: walkSchema, 401: errorSchema, 404: errorSchema, 409: errorSchema },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return startWalk(db, user.id, request.params.id, request.body.planVersion);
  });

  app.put<{ Params: { id: string; placeId: string }; Body: { visited: boolean; visitVersion: number } }>('/api/v1/walks/:id/stops/:placeId/visit', {
    schema: {
      summary: 'Отметить или отменить посещение точки активной прогулки',
      security: bearerSecurity,
      params: { type: 'object', required: ['id', 'placeId'], properties: { id: uuid, placeId: uuid } },
      body: { type: 'object', required: ['visited', 'visitVersion'], properties: { visited: { type: 'boolean' }, visitVersion: visitVersionSchema } },
      response: {
        200: stopSchema,
        401: errorSchema,
        404: errorSchema,
        409: { ...errorSchema, properties: { ...errorSchema.properties, current: stopSchema } },
      },
    },
  }, async (request, reply) => {
    const user = await auth.user(request.headers.authorization);
    const result = await updateVisit(db, user.id, request.params.id, request.params.placeId, request.body.visited, request.body.visitVersion);
    if (result.conflict) return reply.code(409).send({ message: 'Visit has changed', current: result.stop });
    return result.stop;
  });

  app.post<{ Params: { id: string } }>('/api/v1/walks/:id/finish', {
    schema: {
      summary: 'Завершить прогулку и получить итоги',
      security: bearerSecurity, params: walkParams,
      response: { 200: walkSchema, 401: errorSchema, 404: errorSchema, 409: errorSchema },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return finishWalk(db, user.id, request.params.id);
  });

  app.get('/api/v1/walks/history', {
    schema: {
      summary: 'Завершённые прогулки текущего пользователя',
      security: bearerSecurity,
      response: { 200: { type: 'array', items: {
        type: 'object',
        required: ['id', 'completedAt', 'distanceMeters', 'walkingTimeSeconds', 'stops', 'visited'],
        properties: {
          id: uuid, completedAt: timestampSchema, distanceMeters: { type: 'integer' },
          walkingTimeSeconds: { type: 'integer' },
          stops: { type: 'array', items: uuid }, visited: { type: 'array', items: uuid },
        },
      } }, 401: errorSchema },
    },
  }, async request => walkHistory(db, (await auth.user(request.headers.authorization)).id));

  app.get('/api/v1/passport', {
    schema: {
      summary: 'Получить уникальные посещённые места с датой первого визита',
      security: bearerSecurity, response: { 200: passportSchema, 401: errorSchema },
    },
  }, async request => {
    const user = await auth.user(request.headers.authorization);
    return getPassport(db, user.id);
  });
}
