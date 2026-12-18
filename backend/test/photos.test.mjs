import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { openPhoto, photoUrl } from '../dist/photos.js';
import { buildApp } from '../dist/app.js';

test('photo URLs and files are restricted to image keys inside the photo directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guide-photo-test-'));
  try {
    const directory = join(root, 'photos');
    await mkdir(directory);
    await writeFile(join(directory, 'place.jpg'), Buffer.from([255, 216, 255, 217]));
    await writeFile(join(root, 'outside.jpg'), 'outside');
    await symlink(join(root, 'outside.jpg'), join(directory, 'linked.jpg'));

    assert.equal(photoUrl('place.jpg'), '/api/v1/photos/place.jpg');
    assert.equal(photoUrl(null), null);
    assert.equal(photoUrl('../outside.jpg'), null);
    assert.equal(photoUrl('private.txt'), null);

    const photo = await openPhoto(directory, 'place.jpg');
    assert.equal(photo.contentType, 'image/jpeg');
    const chunks = [];
    for await (const chunk of photo.stream) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), Buffer.from([255, 216, 255, 217]));
    assert.equal(await openPhoto(directory, '../outside.jpg'), null);
    assert.equal(await openPhoto(directory, 'linked.jpg'), null);
    assert.equal(await openPhoto(directory, 'missing.png'), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the places API includes a photo URL and serves the referenced image', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'guide-photo-api-'));
  const previous = process.env.GUIDE_PHOTOS_DIR;
  process.env.GUIDE_PHOTOS_DIR = directory;
  const db = new EventEmitter();
  const id = 'a88959e5-5ced-4bb3-9e90-d5dd3c877780';
  const place = {
    id, name: 'Музей «Дом Машарова»', summary: 'Музей', address: null, imageKey: 'place.jpg',
    latitude: 57.15, longitude: 65.53, avgVisitDurationSeconds: 3600, minGpsDwellSeconds: 900,
    opensAt: null, closesAt: null, isOpen24h: false, openWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingHoursNote: null, requiresBooking: false, coordinatesApproximate: false,
    timeZone: 'Asia/Yekaterinburg', category: { slug: 'museums', name: 'Музеи' },
  };
  db.query = async () => ({ rows: [place] });
  db.end = async () => {};
  const app = await buildApp(db);
  try {
    const bytes = Buffer.from([255, 216, 255, 217]);
    await writeFile(join(directory, 'place.jpg'), bytes);
    const detail = await app.inject({ method: 'GET', url: '/api/v1/places/' + id });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().imageUrl, '/api/v1/photos/place.jpg');
    const response = await app.inject({ method: 'GET', url: detail.json().imageUrl });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'image/jpeg');
    assert.deepEqual(response.rawPayload, bytes);
    const missing = await app.inject({ method: 'GET', url: '/api/v1/photos/missing.webp' });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.GUIDE_PHOTOS_DIR;
    else process.env.GUIDE_PHOTOS_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
