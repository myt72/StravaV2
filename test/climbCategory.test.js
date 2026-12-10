const test = require("node:test");
const assert = require("node:assert/strict");
const { climbScore, climbCategory, applyClimbCategory, backfillCache } = require("../lib/climbCategory");

test("categories follow Strava thresholds (strictly greater than)", () => {
  assert.equal(climbCategory(1000, 8), null);
  assert.equal(climbCategory(1000, 8.1), "4");
  assert.equal(climbCategory(2000, 8), "4");
  assert.equal(climbCategory(2000, 8.1), "3");
  assert.equal(climbCategory(4000, 8.1), "2");
  assert.equal(climbCategory(8000, 8.1), "1");
  assert.equal(climbCategory(10000, 8), "1");
  assert.equal(climbCategory(10000, 8.1), "HC");
});

test("flat, descending or missing data is uncategorized", () => {
  assert.equal(climbScore(1000, -5), null);
  assert.equal(climbScore(null, 5), null);
  assert.equal(climbCategory(5000, null), null);
});

test("backfill is idempotent", () => {
  const cache = { segmentData: { 1: [{ distance: 2000, average_grade: 9 }, { distance: 500, average_grade: 2 }], 2: [] } };
  assert.deepEqual(backfillCache(cache), { efforts: 2, updated: 2, categorized: 1 });
  assert.equal(cache.segmentData[1][0].climb_category, "3");
  assert.equal(backfillCache(cache).updated, 0);
  const effort = { distance: 1000, average_grade: 10 };
  assert.equal(applyClimbCategory(effort), true);
  assert.equal(effort.climb_category, "4");
});
