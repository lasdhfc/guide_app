export const slug = { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 64 };
export const uuid = { type: 'string', format: 'uuid' };
export const nullableText = { type: 'string', nullable: true };
export const nullableSeconds = { type: 'integer', minimum: 0, nullable: true };
export const latitude = { type: 'number', minimum: -90, maximum: 90 };
export const longitude = { type: 'number', minimum: -180, maximum: 180 };
export const pointSchema = {
  type: 'object', required: ['latitude', 'longitude'], properties: { latitude, longitude },
};
export const startAtSchema = { type: 'string', format: 'date-time', description: 'Время выхода. По умолчанию используется время запроса.' };

export const errorSchema = {
  type: 'object',
  required: ['message'],
  properties: { message: { type: 'string' } },
};

export const previewBodySchema = {
  type: 'object',
  required: ['start', 'placeIds'],
  properties: {
    start: pointSchema,
    placeIds: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: uuid },
    startAt: startAtSchema,
  },
};

export const previewSchema = {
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

