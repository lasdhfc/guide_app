import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { newAchievements, travelProgress } from "../src/progress.ts";

const assets = new URL("../../app/src/main/assets/", import.meta.url);
const places = JSON.parse(readFileSync(new URL("places.json", assets), "utf8"));
const parks = places
  .filter((p) => p.category.slug === "parks")
  .slice(0, 3)
  .map((p) => p.id);
const others = places
  .filter((p) => p.category.slug !== "parks")
  .slice(0, 3)
  .map((p) => p.id);
const walk = (id, stops, visited = stops) => ({
  id,
  stops,
  visited,
  walkingTimeSeconds: 1200,
  distanceMeters: 1000,
});
const awards = (history, id) => newAchievements(places, history, id).map((a) => a.id);

test("each achievement uses a distinct offline photo from the bundled catalog", () => {
  const { achievements } = travelProgress(places, []);
  const photos = achievements.map((a) => a.photo.imageKey);
  assert.equal(new Set(photos).size, 4);
  for (const file of photos) assert.ok(file && existsSync(new URL("photos/" + file, assets)));
});

test("several newly earned awards are returned together, in display order", () => {
  const all = walk("first", [...parks, ...others]);
  assert.deepEqual(awards([all], all.id), ["first", "explorer", "green"]);
  const repeat = walk("again", [...parks, ...others]);
  assert.deepEqual(awards([repeat, all], repeat.id), []);
  const third = walk("third", others);
  assert.deepEqual(awards([third, repeat, all], third.id), ["three"]);
});

test("partial routes count unique places, never full walks, and history order does not matter", () => {
  const partial = walk("partial", [...parks, ...others], parks.slice(0, 2));
  assert.deepEqual(awards([partial], partial.id), []);
  const overlap = walk("overlap", [...parks, ...others], parks);
  assert.deepEqual(awards([partial, overlap], overlap.id), ["green"]);
  const finish = walk("finish", others.slice(0, 2));
  assert.deepEqual(awards([partial, finish, overlap], finish.id), ["first", "explorer"]);
  assert.deepEqual(awards([partial, finish, overlap], "missing"), []);
});
