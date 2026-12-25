import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const assets = new URL("../../app/src/main/assets/", import.meta.url);
const places = JSON.parse(readFileSync(new URL("places.json", assets), "utf8"));

test("the incorrectly located Kuznetsov plaque stays out of the offline catalog", () => {
  assert.ok(!places.some((p) => p.id === "d9559b4f-1769-528a-86b9-9c34268e826f"));
});

test("published places have bundled WebP photos except the two awaiting photos", () => {
  const awaitingPhotos = new Set([
    "5bfd5c90-dd5d-57aa-b566-7db60c63a1dd", // Городской парк культуры и отдыха
    "fb3ded5e-b6aa-5507-892f-f7413679b5f4", // Дом с кариатидами
  ]);
  assert.ok(places.length > 0);
  for (const place of places) {
    if (!place.imageKey && awaitingPhotos.has(place.id)) continue;
    assert.ok(place.imageKey, place.name);
    const photo = readFileSync(new URL("photos/" + place.imageKey, assets));
    assert.equal(photo.toString("ascii", 0, 4), "RIFF", place.name);
    assert.equal(photo.toString("ascii", 8, 12), "WEBP", place.name);
    assert.equal(photo.readUInt32LE(4) + 8, photo.length, place.name);
  }
});
