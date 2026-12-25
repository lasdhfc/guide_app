import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = {};
const api = await import("../src/api.ts");

function bridge(replies) {
  const calls = [];
  window.Guide = {
    call(id, op, payload) {
      calls.push({ op, ...JSON.parse(payload) });
      const result = replies.shift();
      queueMicrotask(() => window.guideEvent({ type: "response", data: { id, result } }));
    },
  };
  return calls;
}

const plan = {
  start: { latitude: 57.15, longitude: 65.53 },
  startSource: "map",
  placeIds: ["park"],
  timeBudgetMinutes: 60,
};
const stop = { placeId: "park", visitedAt: null, visitVersion: 0 };
const active = { id: "tour", status: "active", stops: [stop], planVersion: 2 };

test("guest route, visit and undo use device storage only", async () => {
  const local = { id: "tour", visited: [] };
  const calls = bridge([{}, local, { ...local, visited: ["park"] }, local, null]);
  await api.preview(false, plan, ["parks"]);
  let walk = await api.begin(false, plan);
  walk = await api.visit(walk, "park");
  walk = await api.visit(walk, "park");
  await api.finish(walk);
  assert.deepEqual(
    calls.map((c) => c.op),
    ["suggest", "start", "visit", "visit", "finish"],
  );
  assert.deepEqual(calls[0].categorySlugs, ["parks"]);
  assert.equal(calls[2].visited, true);
  assert.equal(calls[3].visited, false);
});

test("server draft uses the current plan version and starts the updated version", async () => {
  const calls = bridge([
    { ...active, status: "draft", planVersion: 1 },
    { ...active, status: "draft" },
    active,
  ]);
  const walk = await api.begin(true, plan);
  assert.deepEqual(walk.visited, []);
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/walks/current", "/walks/tour/plan", "/walks/tour/start"],
  );
  assert.equal(calls[1].body.planVersion, 1);
  assert.equal(calls[2].body.planVersion, 2);
});

test("resume active session and reload progress on concurrent visit", async () => {
  const calls = bridge([
    active,
    { status: 409, error: "conflict" },
    { ...active, stops: [{ ...stop, visitedAt: "2026-01-01T12:00:00Z", visitVersion: 1 }] },
  ]);
  const walk = await api.begin(true, plan);
  assert.equal(calls.length, 1);
  const updated = await api.visit(walk, "park");
  assert.deepEqual(calls[1].body, { visited: true, visitVersion: 0 });
  assert.equal(calls[2].path, "/walks/tour");
  assert.deepEqual(updated.visited, ["park"]);
});

test("server authorization failures do not fall back to a device account", async () => {
  const calls = bridge([{ status: 401, error: "expired" }]);
  await assert.rejects(api.journal(true), { status: 401 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].op, "server");
});

test("registration and sign-in never send credentials to the server", async () => {
  const account = { id: "local", email: "walker@example.org" };
  const calls = bridge([account, account]);
  for (const register of [true, false]) {
    assert.deepEqual(await api.login(register, account.email, "local test password"), account);
  }
  assert.deepEqual(
    calls.map(({ op, register }) => [op, register]),
    [
      ["auth", true],
      ["auth", false],
    ],
  );
});
