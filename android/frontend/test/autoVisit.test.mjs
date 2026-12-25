import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceDwell, readyToVisit } from "../src/autoVisit.ts";

const fix = { distance: 60, accuracy: 60 };
const start = () => advanceDwell({ status: "outside" }, 0, fix);

test("30 seconds at the 60 m boundary with four-second GPS updates", () => {
  let state = start();
  for (let second = 0; second <= 30; second++) {
    const now = second * 1000;
    state = advanceDwell(state, now, second % 4 === 0 ? fix : undefined);
    assert.equal(state.remaining, 30 - second);
    assert.equal(readyToVisit(state, now), second === 30);
  }
});

test("distance, accuracy and stale cached locations reset the timer", () => {
  for (const [invalid, reason] of [
    [{ ...fix, distance: 60.01 }, "outside"],
    [{ ...fix, accuracy: 61 }, "weak"],
    [{ ...fix, accuracy: 0 }, "weak"],
    [{ distance: 5 }, "weak"],
    [{ ...fix, ageMs: 5001 }, "lost"],
  ]) {
    const state = advanceDwell(start(), 15000, invalid);
    assert.equal(state.status, reason);
    assert.equal(advanceDwell(state, 16000, fix).remaining, 30);
  }
});

test("a gap over 20 seconds resets with or without a timer tick", () => {
  assert.equal(advanceDwell(start(), 20000).remaining, 10);
  assert.equal(advanceDwell(start(), 20001).status, "lost");
  assert.equal(advanceDwell(start(), 20001, fix).remaining, 30);
});

test("a displayed zero alone does not count without a recent accurate fix", () => {
  const state = advanceDwell(start(), 19000, fix);
  const end = advanceDwell(state, 30000);
  assert.equal(end.remaining, 0);
  assert.equal(readyToVisit(end, 30000), false);
  assert.equal(readyToVisit(advanceDwell(end, 31000, fix), 31000), true);
  assert.equal(readyToVisit(advanceDwell(end, 31000, { ...fix, distance: 62 }), 31000), false);
});
