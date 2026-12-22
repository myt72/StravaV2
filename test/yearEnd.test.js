const test = require("node:test");
const assert = require("node:assert/strict");

const ride = (date, extra = {}) => ({
  start_date: `${date}T12:00:00`, sport_type: "Ride",
  distance: 0, total_elevation_gain: 0, ...extra
});

test("year-end recap combines all-activity totals and keeps ride metrics separate", async () => {
  const { buildYearEnd } = await import("../client/src/lib/yearEnd.js");
  const data = [
    ride("2024-01-01", { distance: 4000, total_elevation_gain: 300 }),
    ride("2025-01-01", { distance: 2000, total_elevation_gain: 200, moving_time: 3600 }),
    { start_date: "2025-02-01T12:00:00", sport_type: "Walk", distance: 9000, total_elevation_gain: 600, moving_time: 9000 },
    ride("2026-01-01", { id: "1", gear_id: "b1", distance: 1000, total_elevation_gain: 100, moving_time: 2000, kudos_count: 0 }),
    ride("2026-01-01", { id: "2", gear_id: "b2", distance: 2000, total_elevation_gain: 50, moving_time: 3000, kudos_count: 8 }),
    ride("2026-01-03", { id: "3", gear_id: "b1", distance: 2000, total_elevation_gain: 200, moving_time: 4000 }),
    { start_date: "2026-01-02T12:00:00", sport_type: "Walk", distance: 6000, total_elevation_gain: 100, moving_time: 10000 },
    { start_date: "2026-01-03T12:00:00", sport_type: "Swim", distance: 1200 },
    { start_date: "2026-01-04T12:00:00", sport_type: "Run", distance: 100000, total_elevation_gain: 100 },
    ride("2027-01-01", { distance: 5000 }),
    ride("invalid", { distance: 100000 })
  ];
  const result = buildYearEnd(data, 2026);
  assert.deepEqual(result.totals, { distance: 112200, elevation: 550, count: 3, activities: 6, movingTime: 9000 });
  assert.deepEqual(result.previous, { distance: 11000, elevation: 800, count: 1, activities: 2, movingTime: 3600 });
  assert.deepEqual(result.ranks, { distance: 1, elevation: 2, count: 1, movingTime: 1 });
  assert.deepEqual(result.rankedYears, { distance: 4, elevation: 4, count: 4, movingTime: 4 });
  assert.equal(result.monthly[0], 112200);
  assert.deepEqual(result.leaders.distance.map(b => b.id), ["b1"]);
  assert.equal(result.leaders.elevation[0].id, "b1");
  assert.equal(result.records.distance.id, "2");
  assert.equal(result.records.elevation.id, "3");
  assert.equal(result.records.kudos.id, "2");
  assert.deepEqual(result.sports, { Walk: { count: 1, distance: 6000 }, Swim: { count: 1, distance: 1200 } });
  assert.equal(result.activeDays, 4);
  assert.equal(result.maxStreak, 4);
});

test("non-riding years participate only in all-activity rankings", async () => {
  const { buildYearEnd } = await import("../client/src/lib/yearEnd.js");
  const result = buildYearEnd([
    ride("2024-01-01", { distance: 100, moving_time: 3600 }),
    { start_date: "2025-01-01T12:00:00", sport_type: "Walk", distance: 1000, total_elevation_gain: 50, moving_time: 50000 },
    { start_date: "2026-01-01T12:00:00", sport_type: "Swim", distance: 2000, total_elevation_gain: 10 }
  ], 2026);
  assert.equal(result.previous.distance, 1000);
  assert.equal(result.previous.count, 0);
  assert.deepEqual(result.ranks, { distance: 1, elevation: 2, count: null, movingTime: null });
  assert.deepEqual(result.rankedYears, { distance: 3, elevation: 3, count: 1, movingTime: 1 });
  assert.equal(result.totals.movingTime, 0);
  assert.equal(result.totals.activities, 1);
});

test("missing and tied data do not fabricate records or bike leaders", async () => {
  const { buildYearEnd } = await import("../client/src/lib/yearEnd.js");
  const empty = buildYearEnd([ride("2024-01-01")], 2026);
  assert.equal(empty.previous, null);
  assert.equal(empty.ranks.count, null);
  assert.equal(empty.records.kudos, null);
  assert.equal(empty.maxStreak, 0);
  const tied = buildYearEnd([
    ride("2026-01-01", { gear_id: "b1", distance: 100 }),
    ride("2026-01-02", { gear_id: "b2", distance: 100 }),
    ride("2026-01-02"),
    ride("2025-01-01", { distance: 200 }),
    ride("2025-01-02"), ride("2025-01-03")
  ], 2026);
  assert.equal(tied.ranks.distance, 1);
  assert.equal(tied.ranks.count, 1);
  assert.deepEqual(tied.leaders.distance.map(b => b.id), ["b1", "b2"]);
  assert.deepEqual(tied.leaders.elevation, []);
  assert.equal(tied.records.kudos, null);
  assert.equal(tied.activeDays, 2);
});

test("year-end series keeps calendar quarters and the final partial week", async () => {
  const { buildYearEndSeries } = await import("../client/src/lib/yearEnd.js");
  const days = [["2024-01-01", 1], ["2024-03-31", 2], ["2024-04-01", 4], ["2024-12-31", 8], ["2025-01-01", 100]];
  const monthly = buildYearEndSeries(days, 2024, "monthly");
  const weekly = buildYearEndSeries(days, 2024, "weekly");
  assert.deepEqual(monthly.quarters, [3, 4, 0, 8]);
  assert.deepEqual(weekly.quarters, monthly.quarters);
  assert.equal(weekly.buckets.length, 53);
  assert.equal(weekly.buckets[52], 8);
  assert.equal(weekly.buckets.reduce((a, b) => a + b, 0), 15);
});

test("wellness series preserves missing periods separately from recorded zeros", async () => {
  const { buildYearEndSeries } = await import("../client/src/lib/yearEnd.js");
  const { aggregateGarminWellness } = await import("../client/src/lib/garminWellness.js");
  const rows = aggregateGarminWellness([
    { date: "2026-01-01", steps: 0, floors: null, moderate: 10, vigorous: 5 },
    { date: "2026-04-01", steps: 1200, floors: 3, moderate: null, vigorous: 4 }
  ], "day");
  const steps = buildYearEndSeries(rows.map(row => [row.key, row.steps]), 2026, "monthly", null);
  const intensity = buildYearEndSeries(rows.map(row => [row.key, row.intensity]), 2026, "weekly", null);
  assert.deepEqual(steps.quarters, [0, 1200, null, null]);
  assert.deepEqual(intensity.quarters, [20, null, null, null]);
  assert.equal(intensity.buckets.filter(value => value != null).length, 1);
});
