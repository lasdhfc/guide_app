import assert from 'node:assert/strict';
import test from 'node:test';
import { planWalk } from '../dist/walk.js';

const start = { latitude: 57.15, longitude: 65.53 };
const departure = new Date('2026-07-08T05:00:00Z');
const stop = (id, longitude, seconds = 60) => ({
  ...start, longitude, id, avgVisitDurationSeconds: seconds,
  opensAt: null, closesAt: null, isOpen24h: true, timeZone: 'Asia/Yekaterinburg',
});
const first = stop('first', 65.54);
const second = stop('second', 65.55);

function routerWithCost(cost) {
  return {
    legTime: async (from, to) => cost(from, to) * 1000,
    route: async points => ({
      distanceMeters: 100,
      walkingTimeSeconds: points.slice(1).reduce((sum, point, index) => sum + cost(points[index], point), 0),
      geometry: { type: 'LineString', coordinates: points.map(point => [point.longitude, point.latitude]) },
    }),
  };
}

test('manual preview considers the complete order rather than the nearest stop alone', async () => {
  const router = routerWithCost((from, to) => {
    if (from.longitude === start.longitude) return to.longitude === first.longitude ? 10 : 20;
    return from.longitude === first.longitude ? 100 : 10;
  });
  const result = await planWalk(router, start, [first, second], departure);
  assert.deepEqual(result.orderedPlaceIds, ['second', 'first']);
  assert.equal(result.totalTimeSeconds, 150);
});

test('time-limited recommendation keeps the visit and walking duration within its budget', async () => {
  const router = routerWithCost(() => 30);
  const result = await planWalk(router, start, [first, second], departure, 100);
  assert.equal(result.orderedPlaceIds.length, 1);
  assert.equal(result.totalTimeSeconds, 90);
  assert.equal(await planWalk(router, start, [first, second], departure, 50), null);
});

test('manual preview communicates a missing duration and booking requirement', async () => {
  const place = { ...stop('reserved', 65.54, null), isOpen24h: false, requiresBooking: true };
  const result = await planWalk(routerWithCost(() => 30), start, [place], departure);
  assert.equal(result.totalTimeSeconds, null);
  assert.deepEqual(result.placeIdsWithoutVisitTime, ['reserved']);
  assert.deepEqual(result.placeIdsWithoutOpeningHours, ['reserved']);
  assert.deepEqual(result.placeIdsRequiringBooking, ['reserved']);
});
