import swagger from '@fastify/swagger';
import Fastify, { type FastifyError } from 'fastify';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { findPlace, findPlaces, listCategories, listPlaces } from './catalog.js';
import { GraphHopper, GraphHopperError, type Point } from './graphhopper.js';
import { planWalk } from './walk.js';
import { openPhoto, photoUrl } from './photos.js';

const slug = { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 64 };
const uuid = { type: 'string', format: 'uuid' };
const nullableText = { type: 'string', nullable: true };
const nullableSeconds = { type: 'integer', minimum: 0, nullable: true };
const latitude = { type: 'number', minimum: -90, maximum: 90 };
const longitude = { type: 'number', minimum: -180, maximum: 180 };
const pointSchema = {
  type: 'object', required: ['latitude', 'longitude'], properties: { latitude, longitude },
};
const startAtSchema = { type: 'string', format: 'date-time', description: 'Время выхода. По умолчанию используется время запроса.' };

const categorySchema = {
  type: 'object',
  required: ['slug', 'name'],
  properties: { slug, name: { type: 'string' } },
};

const placeSchema = {
  type: 'object',
  required: [
    'id', 'name', 'summary', 'address', 'imageKey', 'imageUrl', 'avgVisitDurationSeconds',
    'minGpsDwellSeconds', 'opensAt', 'closesAt', 'isOpen24h', 'openWeekdays', 'openingHoursNote',
    'requiresBooking', 'coordinatesApproximate', 'timeZone', 'latitude', 'longitude', 'category',
  ],
  properties: {
    id: uuid,
    name: { type: 'string' },
    summary: { type: 'string' },
    address: nullableText,
    imageKey: nullableText,
    imageUrl: { ...nullableText, description: 'Путь к фотографии относительно адреса API.' },
    avgVisitDurationSeconds: nullableSeconds,
    minGpsDwellSeconds: nullableSeconds,
    opensAt: nullableText,
    closesAt: nullableText,
    isOpen24h: { type: 'boolean' },
    openWeekdays: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, description: 'Дни недели по ISO: 1 — понедельник, 7 — воскресенье.' },
    openingHoursNote: nullableText,
    requiresBooking: { type: 'boolean' },
    coordinatesApproximate: { type: 'boolean' },
    timeZone: { type: 'string' },
    latitude,
    longitude,
    category: categorySchema,
  },
};

const errorSchema = {
  type: 'object',
  required: ['message'],
  properties: { message: { type: 'string' } },
};

const previewBodySchema = {
  type: 'object',
  required: ['start', 'placeIds'],
  properties: {
    start: pointSchema,
    placeIds: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: uuid },
    startAt: startAtSchema,
  },
};

const suggestBodySchema = {
  type: 'object',
  required: ['start', 'timeBudgetMinutes'],
  properties: {
    start: pointSchema,
    categorySlugs: { type: 'array', maxItems: 32, uniqueItems: true, items: slug },
    timeBudgetMinutes: { type: 'integer', minimum: 1, maximum: 720 },
    startAt: startAtSchema,
  },
};

const previewSchema = {
  type: 'object',
  required: [
    'orderedPlaceIds', 'distanceMeters', 'walkingTimeSeconds', 'visitTimeSeconds',
    'waitingTimeSeconds', 'startAt', 'totalTimeSeconds', 'placeIdsWithoutVisitTime',
    'placeIdsWithoutOpeningHours', 'placeIdsRequiringBooking', 'geometry',
  ],
  properties: {
    orderedPlaceIds: { type: 'array', items: uuid },
    distanceMeters: { type: 'integer', minimum: 0 },
    walkingTimeSeconds: { type: 'integer', minimum: 0 },
    visitTimeSeconds: { type: 'integer', minimum: 0 },
    waitingTimeSeconds: { type: 'integer', minimum: 0 },
    startAt: { type: 'string', format: 'date-time' },
    totalTimeSeconds: nullableSeconds,
    placeIdsWithoutVisitTime: { type: 'array', items: uuid },
    placeIdsWithoutOpeningHours: { type: 'array', items: uuid },
    placeIdsRequiringBooking: { type: 'array', items: uuid },
    geometry: {
      type: 'object',
      required: ['type', 'coordinates'],
      properties: {
        type: { type: 'string', enum: ['LineString'] },
        coordinates: {
          type: 'array', minItems: 2,
          items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } },
          description: 'Координаты GeoJSON в порядке [долгота, широта].',
        },
      },
    },
  },
};

export async function buildApp(db: Pool, logger = false, graphhopperUrl = 'http://127.0.0.1:8989') {
  const app = Fastify({ logger });
  const router = new GraphHopper(graphhopperUrl);
  const photosDirectory = process.env.GUIDE_PHOTOS_DIR ?? fileURLToPath(new URL('../.local/photos/', import.meta.url));
  db.on('error', (err) => app.log.error({ err }, 'Idle PostgreSQL connection failed'));
  app.addHook('onClose', async () => db.end());

  await app.register(swagger, {
    openapi: { info: { title: 'Тюмень · API путеводителя', version: '0.1.0' } },
  });
  const demo = new URL('../demo/', import.meta.url);
  const leaflet = import.meta.resolve('leaflet');
  for (const [path, type, file] of [
    ['/demo/', 'text/html', new URL('index.html', demo)],
    ['/demo/map.css', 'text/css', new URL('map.css', demo)],
    ['/demo/map.js', 'text/javascript', new URL('map.js', demo)],
    ['/demo/leaflet.css', 'text/css', new URL('leaflet.css', leaflet)],
    ['/demo/leaflet.js', 'text/javascript', new URL('leaflet.js', leaflet)],
  ] as const) {
    app.get(path, { schema: { hide: true } }, (_request, reply) => reply.type(type).send(createReadStream(file)));
  }
  app.get('/demo', { schema: { hide: true } }, (_request, reply) => reply.redirect('/demo/'));

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ message: error.message });
    }
    request.log.error({ err: error }, 'Request failed');
    return reply.code(500).send({ message: 'Internal server error' });
  });

  app.get('/health', {
    schema: {
      summary: 'Проверить доступность каталога',
      response: {
        200: { type: 'object', required: ['status'], properties: { status: { type: 'string' } } },
        503: errorSchema,
      },
    },
  }, async (request, reply) => {
    try {
      await db.query('SELECT 1 FROM places LIMIT 1');
      return { status: 'ok' };
    } catch (err) {
      request.log.error({ err }, 'Catalog database unavailable');
      return reply.code(503).send({ message: 'Catalog database unavailable' });
    }
  });

  app.get('/api/v1/categories', {
    schema: {
      summary: 'Список категорий',
      response: { 200: { type: 'array', items: categorySchema }, 500: errorSchema },
    },
  }, () => listCategories(db));

  app.get<{ Querystring: { category?: string[] } }>('/api/v1/places', {
    schema: {
      summary: 'Список опубликованных мест Тюмени',
      querystring: {
        type: 'object',
        properties: {
          category: {
            type: 'array', items: slug, minItems: 1, maxItems: 32,
            description: 'Одно или несколько значений category. Место подходит, если совпадает любая категория.',
          },
        },
      },
      response: { 200: { type: 'array', items: placeSchema }, 400: errorSchema, 500: errorSchema },
    },
  }, async (request) => (await listPlaces(db, request.query.category)).map(place => ({
    ...place, imageUrl: photoUrl(place.imageKey),
  })));

  app.get<{ Params: { id: string } }>('/api/v1/places/:id', {
    schema: {
      summary: 'Карточка опубликованного места',
      params: { type: 'object', required: ['id'], properties: { id: uuid } },
      response: { 200: placeSchema, 400: errorSchema, 404: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    const place = await findPlace(db, request.params.id);
    if (!place) {
      return reply.code(404).send({ message: 'Place not found' });
    }
    return { ...place, imageUrl: photoUrl(place.imageKey) };
  });

  app.get<{ Params: { key: string } }>('/api/v1/photos/:key', {
    schema: {
      summary: 'Получить фотографию места',
      params: {
        type: 'object', required: ['key'],
        properties: { key: { type: 'string', maxLength: 128 } },
      },
      response: { 200: { type: 'string', format: 'binary' }, 404: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    const photo = await openPhoto(photosDirectory, request.params.key);
    if (!photo) return reply.code(404).send({ message: 'Photo not found' });
    return reply.type(photo.contentType)
      .header('Content-Length', photo.size)
      .header('Cache-Control', 'public, max-age=300')
      .send(photo.stream);
  });

  app.post<{ Body: { start: Point; placeIds: string[]; startAt?: string } }>('/api/v1/routes/preview', {
    schema: {
      summary: 'Рассчитать пеший маршрут и порядок посещения выбранных мест',
      body: previewBodySchema,
      response: { 200: previewSchema, 400: errorSchema, 404: errorSchema, 422: errorSchema, 500: errorSchema, 503: errorSchema },
    },
  }, async (request, reply) => {
    const startAt = request.body.startAt === undefined ? new Date() : new Date(request.body.startAt);
    if (!Number.isFinite(startAt.getTime())) {
      return reply.code(400).send({ message: 'Invalid startAt' });
    }
    const ids = request.body.placeIds.map(id => id.toLowerCase());
    if (new Set(ids).size < ids.length) {
      return reply.code(400).send({ message: 'Place ids must be unique' });
    }

    const byId = new Map((await findPlaces(db, ids)).map(place => [place.id, place]));
    const places = [];
    for (const id of ids) {
      const place = byId.get(id);
      if (!place) return reply.code(404).send({ message: 'One or more places were not found' });
      places.push(place);
    }

    try {
      const route = await planWalk(router, request.body.start, places, startAt);
      if (!route) return reply.code(422).send({ message: 'No walking route through the selected places' });
      return route;
    } catch (err) {
      if (!(err instanceof GraphHopperError)) throw err;
      request.log.warn({ err }, 'Walking router unavailable');
      return reply.code(503).send({ message: 'Walking router unavailable' });
    }
  });

  app.post<{ Body: { start: Point; categorySlugs?: string[]; timeBudgetMinutes: number; startAt?: string } }>('/api/v1/routes/suggest', {
    schema: {
      summary: 'Подобрать пеший маршрут по интересам на заданное время',
      body: suggestBodySchema,
      response: { 200: previewSchema, 400: errorSchema, 422: errorSchema, 500: errorSchema, 503: errorSchema },
    },
  }, async (request, reply) => {
    const { start, categorySlugs, timeBudgetMinutes } = request.body;
    const startAt = request.body.startAt === undefined ? new Date() : new Date(request.body.startAt);
    if (!Number.isFinite(startAt.getTime())) {
      return reply.code(400).send({ message: 'Invalid startAt' });
    }

    const budget = timeBudgetMinutes * 60;
    const longitudeScale = Math.cos(start.latitude * Math.PI / 180);
    const proximity = (point: Point) => Math.hypot(
      point.latitude - start.latitude, (point.longitude - start.longitude) * longitudeScale,
    );
    const candidates = (await listPlaces(db, categorySlugs?.length ? categorySlugs : undefined))
      .filter(place => !place.requiresBooking && place.avgVisitDurationSeconds !== null && place.avgVisitDurationSeconds <= budget)
      .sort((a, b) => proximity(a) - proximity(b))
      .slice(0, 20);

    try {
      const route = await planWalk(router, start, candidates, startAt, budget);
      if (!route) return reply.code(422).send({ message: 'No walking route fits the time budget and interests' });
      return route;
    } catch (err) {
      if (!(err instanceof GraphHopperError)) throw err;
      request.log.warn({ err }, 'Walking router unavailable');
      return reply.code(503).send({ message: 'Walking router unavailable' });
    }
  });

  app.get('/openapi.json', { schema: { hide: true } }, () => app.swagger());
  return app;
}
