const test = require("node:test");
const assert = require("node:assert/strict");

test("prior-year totals include all activities while rides rank by their strongest outlier", async () => {
  const { buildOnThisDay } = await import("../client/src/lib/onThisDay.js");
  const activity = (id, date, sport, distance, elevation, time) => ({
    id, start_date: `${date}T12:00:00`, sport_type: sport,
    distance, total_elevation_gain: elevation, moving_time: time
  });
  const activities = [
    activity("long", "2024-12-09", "Ride", 300, 10, 100),
    activity("climb", "2023-12-09", "VirtualRide", 100, 1000, 100),
    activity("walk", "2022-12-09", "Walk", 20, 5, 40),
    activity("current", "2025-12-09", "Ride", 100, 10, 100),
    activity("other", "2021-12-08", "Ride", 100, 10, 100),
    activity("baseline", "2020-01-01", "Ride", 250, 10, 100),
    { sport_type: "Ride", start_date: "invalid" }
  ];
  const result = buildOnThisDay(activities, "2025-12-09");
  assert.equal(result.count, 3);
  assert.equal(result.distance, 420);
  assert.equal(result.elevation, 1015);
  assert.deepEqual(result.rides.map(row => row.activity.id), ["climb", "long"]);
  assert.deepEqual(result.rides.map(row => row.standout), ["Elevation", "Distance"]);
  assert.equal(buildOnThisDay(activities, "2024-12-09").count, 2);
  assert.equal(buildOnThisDay(activities, "").count, 0);
});

test("moving-time outliers rank above rides with missing metrics", async () => {
  const { buildOnThisDay } = await import("../client/src/lib/onThisDay.js");
  const rides = [
    { id: "missing", sport_type: "Ride", start_date: "2023-06-01T12:00:00" },
    { id: "short", sport_type: "Ride", start_date: "2022-06-01T12:00:00", moving_time: 30 },
    { id: "long", sport_type: "Ride", start_date: "2021-06-01T12:00:00", moving_time: 1000 },
    { id: "baseline", sport_type: "Ride", start_date: "2020-01-01T12:00:00", moving_time: 100 }
  ];
  const result = buildOnThisDay(rides, "2024-06-01");
  assert.deepEqual(result.rides.map(row => row.activity.id), ["long", "short", "missing"]);
  assert.equal(result.rides[0].standout, "Moving time");
});

test("leap day matches only leap days and zero-variance metrics have deterministic ordering", async () => {
  const { buildOnThisDay } = await import("../client/src/lib/onThisDay.js");
  const rides = [
    { id: "older", sport_type: "Ride", start_date: "2016-02-29T12:00:00", distance: 0 },
    { id: "newer", sport_type: "Ride", start_date: "2020-02-29T12:00:00", distance: 0 },
    { id: "not-leap", sport_type: "Ride", start_date: "2021-02-28T12:00:00", distance: 0 }
  ];
  const result = buildOnThisDay(rides, "2024-02-29");
  assert.equal(result.count, 2);
  assert.deepEqual(result.rides.map(row => row.activity.id), ["newer", "older"]);
  assert.equal(result.rides[0].standout, undefined);
});
