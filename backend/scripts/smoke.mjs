import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const start = { latitude: 57.15109, longitude: 65.53663 };
const startAt = '2026-07-08T06:00:00Z';

async function request(path, payload) {
  const response = await fetch(base + path, {
    ...(payload && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(20000),
  });
  return { status: response.status, body: await response.json() };
}

function checkRoute(route) {
  assert.ok(route.orderedPlaceIds.length > 0);
  assert.ok(route.geometry.coordinates.length >= 2);
  assert.ok(route.distanceMeters >= 0);
  if (route.totalTimeSeconds !== null) {
    assert.equal(route.totalTimeSeconds, route.walkingTimeSeconds + route.visitTimeSeconds + route.waitingTimeSeconds);
  }
}

const health = await request('/health');
assert.equal(health.status, 200);
assert.equal(health.body.status, 'ok');
const catalog = await request('/api/v1/places');
assert.equal(catalog.status, 200);
const places = catalog.body;
assert.ok(places.length > 0, 'Catalog is empty');
assert.ok(places.every(place => 'imageUrl' in place && 'minGpsDwellSeconds' in place));

const category = places[0].category.slug;
const filtered = await request('/api/v1/places?category=' + category);
assert.equal(filtered.status, 200);
assert.ok(filtered.body.length > 0 && filtered.body.every(place => place.category.slug === category));

const picked = places.filter(place => place.isOpen24h).slice(0, 3).map(place => place.id);
assert.ok(picked.length > 0, 'At least one open-air place is needed for the smoke test');
const preview = await request('/api/v1/routes/preview', { start, placeIds: picked, startAt });
assert.equal(preview.status, 200, JSON.stringify(preview.body));
checkRoute(preview.body);
assert.deepEqual(new Set(preview.body.orderedPlaceIds), new Set(picked));

const suggestion = await request('/api/v1/routes/suggest', { start, startAt, timeBudgetMinutes: 120 });
assert.equal(suggestion.status, 200, JSON.stringify(suggestion.body));
checkRoute(suggestion.body);
assert.ok(suggestion.body.totalTimeSeconds <= 7200);
assert.deepEqual(suggestion.body.placeIdsRequiringBooking, []);

const invalid = await request('/api/v1/routes/preview', { start: { ...start, latitude: 91 }, placeIds: picked });
assert.equal(invalid.status, 400);
assert.equal((await request('/api/v1/places/00000000-0000-0000-0000-000000000000')).status, 404);
assert.equal((await request('/api/v1/photos/missing-smoke-test.jpg')).status, 404);
const openApi = await request('/openapi.json');
assert.equal(openApi.status, 200);
assert.ok(openApi.body.paths['/api/v1/photos/{key}']);

console.log(`Проверено: ${places.length} мест, фильтр категорий, ${picked.length} точки маршрута, подбор на ${Math.round(suggestion.body.totalTimeSeconds / 60)} мин, ошибки API и контракт OpenAPI.`);
