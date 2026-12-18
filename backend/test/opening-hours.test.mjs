import assert from 'node:assert/strict';
import test from 'node:test';
import { localWeekClockMs, visitStartsAt, visitWindow } from '../dist/opening-hours.js';

const local = iso => localWeekClockMs(new Date(iso), 'Asia/Yekaterinburg');

test('a visit waits until the next open weekday', () => {
  const museum = visitWindow({
    avgVisitDurationSeconds: 3600, opensAt: '11:00:00', closesAt: '20:00:00',
    isOpen24h: false, openWeekdays: [3, 4, 5, 6, 7],
  });
  const monday = local('2026-07-06T04:00:00Z');
  assert.equal(visitStartsAt(monday, museum) - monday, 50 * 3600000);
});

test('overnight opening remains available after the week boundary', () => {
  const window = visitWindow({
    avgVisitDurationSeconds: 1800, opensAt: '22:00:00', closesAt: '02:00:00',
    isOpen24h: false, openWeekdays: [7],
  });
  const monday = local('2026-07-05T20:00:00Z');
  assert.equal(visitStartsAt(monday, window), monday);
  const tooLate = local('2026-07-05T20:45:00Z');
  assert.equal(visitStartsAt(tooLate, window) - tooLate, 164.25 * 3600000);
});

test('a visit must fit before closing', () => {
  const window = visitWindow({
    avgVisitDurationSeconds: 3600, opensAt: '10:00:00', closesAt: '10:30:00',
    isOpen24h: false, openWeekdays: [1, 2, 3, 4, 5, 6, 7],
  });
  assert.equal(visitStartsAt(local('2026-07-07T05:00:00Z'), window), Infinity);
});
