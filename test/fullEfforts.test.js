const test = require("node:test");
const assert = require("node:assert/strict");
const fe = require("../lib/fullEfforts");

const activities = [
  { id: "1", sport_type: "Ride", start_date: "2024-01-01T00:00:00Z" },
  { id: "2", sport_type: "Ride", start_date: "2025-01-01T00:00:00Z" },
  { id: "3", sport_type: "Run", start_date: "2025-02-01T00:00:00Z" }
];

test("rides needing a full fetch skip marked rides and runs", () => {
  assert.deepEqual(fe.ridesNeedingFull(activities, {}).map(a => a.id), ["1", "2"]);
  assert.deepEqual(fe.ridesNeedingFull(activities, { "2": "t" }).map(a => a.id), ["1"]);
  assert.deepEqual(fe.ridesNeedingFull(activities, { "1": "t", "2": "t" }), []);
});

test("merging keeps fetched efforts and cached ones the fetch lacks", () => {
  const existing = [{ segment_id: 1, start_date: "a" }, { segment_id: 9, start_date: "z" }];
  const fresh = [{ segment_id: 1, start_date: "a", elapsed_time: 5 }, { segment_id: 2, start_date: "b" }];
  const merged = fe.mergeFullEfforts(existing, fresh);
  assert.equal(merged.length, 3);
  assert.equal(merged.find(e => e.segment_id === 1).elapsed_time, 5);
  assert.deepEqual(fe.mergeFullEfforts(undefined, fresh), fresh);
});

test("fetchRide rejects failed or malformed responses instead of returning empty efforts", async () => {
  const norm = e => e;
  const ok = body => async () => ({ ok: true, status: 200, json: async () => body });
  assert.deepEqual(await fe.fetchRide("1", ok({ segment_efforts: [{ a: 1 }] }), norm), { efforts: [{ a: 1 }] });
  assert.deepEqual(await fe.fetchRide("1", async () => ({ ok: false, status: 429 }), norm), { rateLimited: true });
  await assert.rejects(fe.fetchRide("1", async () => ({ ok: false, status: 500 }), norm), /HTTP 500/);
  await assert.rejects(fe.fetchRide("1", ok({}), norm), /segment_efforts/);
});
