import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../dist/app.js';

const databaseUrl = process.env.GUIDE_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.startsWith('/guide_release_one_test_')) {
  throw new Error('Use scripts/dev.sh release-test to create a disposable test database');
}
const db = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
const messages = new Map();
const app = await buildApp(db, false, process.env.GRAPHHOPPER_URL, {
  secret: randomBytes(32),
  deliverCode: async message => messages.set(message.email, message),
});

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
async function issue(email) {
  const response = await request('POST', '/api/v1/auth/code', 202, { email });
  assert.deepEqual(Object.keys(response).sort(), ['expiresInSeconds', 'retryAfterSeconds']);
  const code = messages.get(email).code;
  assert.match(code, /^[0-9]{6}$/);
  return code;
}
async function permitResend(email) {
  await db.query("UPDATE email_login_codes SET requested_at = now() - interval '61 seconds' WHERE email = $1", [email]);
}
async function verify(email, code, expected = 200) {
  return request('POST', '/api/v1/auth/verify', expected, { email, code });
}
const passport = token => request('GET', '/api/v1/passport', 200, undefined, token);

try {
  const initialCode = await issue(emailA);
  const saved = await db.query('SELECT code_digest FROM email_login_codes WHERE email = $1', [emailA]);
  assert.notEqual(saved.rows[0].code_digest, initialCode);
  await request('POST', '/api/v1/auth/code', 429, { email: emailA });
  const wrongCode = initialCode === '000000' ? '000001' : '000000';
  for (let attempt = 0; attempt < 5; attempt++) await verify(emailA, wrongCode, 401);
  await verify(emailA, initialCode, 401);
  await permitResend(emailA);
  const code = await issue(emailA);
  const firstUser = await verify(emailA, code);
  await verify(emailA, code, 401);
  assert.equal((await request('GET', '/api/v1/auth/me', 200, undefined, firstUser.accessToken)).id, firstUser.user.id);
  await request('GET', '/api/v1/auth/me', 401);

  const expiring = await issue(emailB);
  await db.query('UPDATE email_login_codes SET expires_at = now() WHERE email = $1', [emailB]);
  await verify(emailB, expiring, 401);
  await permitResend(emailB);
  const secondUser = await verify(emailB, await issue(emailB));
  assert.notEqual(firstUser.user.id, secondUser.user.id);
  const token = firstUser.accessToken;
  const otherToken = secondUser.accessToken;
  console.log('Коды, срок действия, ограничение повторов и изоляция учётных записей проверены.');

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
  await permitResend(emailA);
  const returned = await verify(emailA, await issue(emailA));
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
