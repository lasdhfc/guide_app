import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../dist/app.js';

const databaseUrl = process.env.GUIDE_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.startsWith('/guide_release_one_test_')) {
  throw new Error('Use scripts/dev.sh release-test to create a disposable test database');
}
const db = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
const app = await buildApp(db, false, process.env.GRAPHHOPPER_URL);

async function request(method, url, expected, payload, token) {
  const response = await app.inject({
    method, url,
    ...(payload !== undefined && { payload }),
    ...(token && { headers: { authorization: `Bearer ${token}` } }),
  });
  assert.equal(response.statusCode, expected, `${method} ${url}`);
  return response.body ? response.json() : null;
}

const emailA = `test-${randomUUID()}@example.invalid`;
const emailB = `test-${randomUUID()}@example.invalid`;
const password = 'Test walking phrase 2026';
const register = (email, expected = 201, secret = password) => request('POST', '/api/v1/auth/register', expected, { email, password: secret });
const login = (email, expected = 200, secret = password) => request('POST', '/api/v1/auth/login', expected, { email, password: secret });
const passport = token => request('GET', '/api/v1/passport', 200, undefined, token);

try {
  await register(emailA, 400, 'short');
  const firstUser = await register(emailA);
  const saved = await db.query('SELECT password_salt, password_hash FROM users WHERE email = $1', [emailA]);
  assert.equal(saved.rows[0].password_salt.length, 16);
  assert.equal(saved.rows[0].password_hash.length, 32);
  await register(emailA, 409);
  await login(emailA, 401, 'Wrong password phrase');
  await login(emailB, 401);
  assert.equal((await login(emailA)).user.id, firstUser.user.id);
  assert.equal((await request('GET', '/api/v1/auth/me', 200, undefined, firstUser.accessToken)).id, firstUser.user.id);
  await request('GET', '/api/v1/auth/me', 401);
  const secondUser = await register(emailB);
  assert.notEqual(firstUser.user.id, secondUser.user.id);
  const token = firstUser.accessToken;
  const otherToken = secondUser.accessToken;
  console.log('Регистрация, пароль, повторный вход и изоляция учётных записей проверены.');

  assert.equal(await request('GET', '/api/v1/walks/current', 200, undefined, token), null);
  const places = await request('GET', '/api/v1/places', 200);
  const start = { latitude: 57.15109, longitude: 65.53663 };
  const selected = places.filter(place => place.isOpen24h)
    .sort((a, b) => Math.hypot(a.latitude - start.latitude, a.longitude - start.longitude) -
      Math.hypot(b.latitude - start.latitude, b.longitude - start.longitude))
    .slice(0, 2).map(place => place.id);
  assert.equal(selected.length, 2);
  const plan = { start, startSource: 'map', placeIds: selected, timeBudgetMinutes: 120, startAt: '2026-07-08T06:00:00Z' };
  const createBody = { ...plan, id: randomUUID() };
  const created = await request('POST', '/api/v1/walks', 200, createBody, token);
  assert.equal(created.status, 'draft');
  assert.equal(created.planVersion, 1);
  assert.equal((await request('POST', '/api/v1/walks', 200, createBody, token)).id, created.id);
  const path = `/api/v1/walks/${created.id}`;
  await request('GET', path, 404, undefined, otherToken);
  const edited = await request('PUT', path + '/plan', 200, { ...plan, placeIds: [selected[0]], planVersion: 1 }, token);
  assert.equal(edited.planVersion, 2);
  assert.equal(edited.stops.length, 1);
  await request('PUT', path + '/plan', 409, { ...plan, planVersion: 1 }, token);
  const expanded = await request('PUT', path + '/plan', 200, { ...plan, planVersion: 2 }, token);
  await request('POST', path + '/start', 409, { planVersion: 2 }, token);
  const active = await request('POST', path + '/start', 200, { planVersion: expanded.planVersion }, token);
  assert.equal(active.status, 'active');
  assert.equal((await request('GET', '/api/v1/walks/current', 200, undefined, token)).id, active.id);
  await request('PUT', path + '/plan', 409, { ...plan, planVersion: active.planVersion }, token);
  const pending = await request('POST', '/api/v1/walks', 200, plan, token);
  await request('POST', `/api/v1/walks/${pending.id}/start`, 409, { planVersion: pending.planVersion }, token);

  const placeId = active.stops[0].placeId;
  const visitPath = path + '/stops/' + placeId + '/visit';
  await request('PUT', visitPath, 404, { visited: true, visitVersion: 0 }, otherToken);
  const simultaneous = await Promise.all([
    request('PUT', visitPath, 200, { visited: true, visitVersion: 0 }, token),
    request('PUT', visitPath, 200, { visited: true, visitVersion: 0 }, token),
  ]);
  assert.ok(simultaneous.every(mark => mark.visitVersion === 1));
  assert.equal((await passport(token)).length, 1);
  assert.equal((await passport(otherToken)).length, 0);
  assert.equal((await request('PUT', visitPath, 200, { visited: true, visitVersion: 0 }, token)).visitVersion, 1);
  const undone = await request('PUT', visitPath, 200, { visited: false, visitVersion: 1 }, token);
  assert.equal(undone.visitedAt, null);
  assert.equal((await passport(token)).length, 0);
  const stale = await request('PUT', visitPath, 409, { visited: true, visitVersion: 0 }, token);
  assert.equal(stale.current.visitVersion, 2);
  assert.equal(stale.current.visitedAt, null);
  await request('PUT', visitPath, 200, { visited: true, visitVersion: 2 }, token);
  const stamp = (await passport(token))[0];
  const finished = await request('POST', path + '/finish', 200, undefined, token);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.visitedCount, 1);
  assert.equal(finished.totalStops, 2);
  const history = key => request('GET', '/api/v1/walks/history', 200, undefined, key);
  await request('GET', '/api/v1/walks/history', 401);
  assert.deepEqual(await history(otherToken), []);
  const [entry] = await history(token);
  assert.deepEqual(entry.visited, [placeId]);
  assert.deepEqual(entry.stops, active.route.orderedPlaceIds);
  assert.equal(entry.distanceMeters, active.route.distanceMeters);
  assert.ok(finished.elapsedSeconds >= 0);
  await request('POST', path + '/finish', 200, undefined, token);
  await request('PUT', visitPath, 409, { visited: false, visitVersion: 3 }, token);

  const repeat = await request('POST', '/api/v1/walks', 200, { ...plan, placeIds: [placeId] }, token);
  const repeatPath = `/api/v1/walks/${repeat.id}`;
  await request('POST', repeatPath + '/start', 200, { planVersion: repeat.planVersion }, token);
  const repeatVisit = repeatPath + '/stops/' + placeId + '/visit';
  await request('PUT', repeatVisit, 200, { visited: true, visitVersion: 0 }, token);
  assert.equal((await passport(token)).length, 1);
  await request('PUT', repeatVisit, 200, { visited: false, visitVersion: 1 }, token);
  assert.deepEqual(await passport(token), [stamp]);
  await request('POST', repeatPath + '/finish', 200, undefined, token);

  await request('POST', '/api/v1/auth/logout', 204, undefined, token);
  await request('GET', '/api/v1/passport', 401, undefined, token);
  const returned = await login(emailA);
  assert.equal(returned.user.id, firstUser.user.id);
  assert.deepEqual(await passport(returned.accessToken), [stamp]);
  const expiredToken = createHash('sha256').update(otherToken).digest('hex');
  await db.query('UPDATE sessions SET expires_at = now() WHERE token_digest = $1', [expiredToken]);
  await request('GET', '/api/v1/auth/me', 401, undefined, otherToken);
  const contract = await request('GET', '/openapi.json', 200);
  assert.ok(contract.paths['/api/v1/passport']);
  assert.equal(contract.components.securitySchemes.bearerAuth.scheme, 'bearer');
  console.log('Черновик, пересчёт, прохождение, отмена отметки, завершение и паспорт после повторного входа проверены.');
} finally {
  await app.close();
}
