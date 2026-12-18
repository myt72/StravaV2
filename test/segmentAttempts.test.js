const test = require("node:test");
const assert = require("node:assert/strict");

test("category lookup finds a categorized effort and ignores uncategorized or missing segments", async () => {
  const { segmentClimbCategories, formatClimbCategory, climbCategoryColumn } = await import("../client/src/lib/climbCategory.js");
  const categories = segmentClimbCategories({
    1: [{ segment_id: 1, climb_category: null }, { segment_id: 2 }],
    2: [{ segment_id: 1, climb_category: "3" }, { segment_id: 2, climb_category: null }]
  });
  assert.equal(formatClimbCategory(categories.get("1")), "Cat 3");
  assert.equal(formatClimbCategory(categories.get("2")), "—");
  const column = climbCategoryColumn(row => row.category);
  assert.ok(column.value({ category: "HC" }) > column.value({ category: "1" }));
  assert.equal(column.value({ category: null }), null);
  assert.equal(column.render({ category: null }), "");
  assert.equal(column.render({ category: "4" }), "Cat 4");
  assert.equal(formatClimbCategory(null, ""), "");
});

let bestSegmentAttemptsByBike, bestSegmentAttemptsByYear, buildSegmentAttempts, filterSegmentAttempts, applyGlobalFilters;
test.before(async () => {
  ({ bestSegmentAttemptsByBike, bestSegmentAttemptsByYear, buildSegmentAttempts, filterSegmentAttempts, filterSegmentRanges, buildYearComparison, applyGlobalFilters } = await import("../client/src/lib/analytics.js"));
});

test("segment detail starts with all cached attempts and combines independent filters", () => {
  const activities = [
    { id: "1", sport_type: "Ride", gear_id: "b1", start_date: "2024-01-01T10:00:00" },
    { id: "2", sport_type: "Ride", gear_id: "b2", start_date: "2023-01-02T10:00:00" },
    { id: "3", sport_type: "Ride", start_date: "2024-01-02T10:00:00" }
  ];
  const segmentData = {
    "1": [{ segment_id: 1, elapsed_time: 60 }, { segment_id: 2 }],
    "2": [{ segment_id: 1, elapsed_time: 70 }],
    "3": [{ segment_id: 1, elapsed_time: 80 }]
  };
  const filtered = applyGlobalFilters({ activities, segmentData }, { dateRange: "all", activityType: "all", bike: "b1" });
  assert.equal(buildSegmentAttempts(segmentData, filtered.activities)[0].attempts.length, 1);
  const rows = buildSegmentAttempts(segmentData, activities, null, { segmentId: "1" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts.length, 3);
  assert.equal(filterSegmentAttempts(rows[0].attempts).length, 3);
  assert.deepEqual(filterSegmentAttempts(rows[0].attempts, { bike: "b2", year: "2023", weekday: "0" }).map(a => a.activity.id), ["2"]);
  assert.equal(filterSegmentAttempts(rows[0].attempts, { bike: "b2", year: "2024" }).length, 0);
  assert.deepEqual(filterSegmentAttempts(rows[0].attempts, { bike: "none", weekday: "1" }).map(a => a.activity.id), ["3"]);
  assert.deepEqual(buildSegmentAttempts(segmentData, activities, null, { segmentId: "404" }), []);
});

test("segment attempts count every effort, join filtered bikes, and respect exclusions", () => {
  const activities = [
    { id: "9007199254740993", sport_type: "Ride", gear_id: "b1", start_date: "2024-01-01T10:00:00" },
    { id: "2", sport_type: "Ride", gear_id: "b2", start_date: "2023-12-31T10:00:00" }
  ];
  const segmentData = {
    "9007199254740993": [
      { segment_id: 1, segment_name: "Hill", start_date: "2024-01-01T10:10:00", elapsed_time: 80 },
      { segment_id: 1, segment_name: "Hill", start_date: "2024-01-01T10:20:00", elapsed_time: 65 },
      { segment_id: 2, segment_name: "Excluded", elapsed_time: 20 }
    ],
    "2": [{ segment_id: 1, segment_name: "Hill", elapsed_time: 50 }],
    "orphan": [{ segment_id: 3, segment_name: "Orphan" }]
  };
  const rows = buildSegmentAttempts(segmentData, activities, new Set(["2"]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts.length, 3);
  assert.equal(rows[0].bestTime, 50);
  assert.equal(rows[0].lastDate, "2024-01-01T10:20:00");
  assert.equal(new Set(rows[0].attempts.map(a => a.key)).size, 3);

  const filtered = applyGlobalFilters({ activities, segmentData }, { dateRange: "all", activityType: "all", bike: "b1" });
  const bikeRows = buildSegmentAttempts(segmentData, filtered.activities, new Set(["2"]));
  assert.equal(bikeRows[0].attempts.length, 2);
  assert.equal(bikeRows[0].bestTime, 65);
});

test("year and weekday apply to effort date, including missing and invalid dates", () => {
  const activities = [
    { id: "1", start_date: "2023-12-31T10:00:00" },
    { id: "2", start_date: "2024-01-02T10:00:00" },
    { id: "3", start_date: null }
  ];
  const data = {
    "1": [{ segment_id: 1, start_date: "2024-01-01T10:00:00", elapsed_time: 0 }],
    "2": [{ segment_id: 1, elapsed_time: 20 }],
    "3": [{ segment_id: 1, start_date: "invalid", elapsed_time: 30 }]
  };
  assert.equal(buildSegmentAttempts(data, activities)[0].attempts.length, 3);
  const monday = buildSegmentAttempts(data, activities, null, { year: "2024", weekday: "0" });
  assert.equal(monday[0].attempts.length, 1);
  assert.equal(monday[0].attempts[0].activity.id, "1");
  assert.equal(monday[0].bestTime, null);
  assert.equal(buildSegmentAttempts(data, activities, null, { year: "2023" }).length, 0);
});

test("lookback filters attempts before calculating counts, best time and latest date", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const cutoff = now - 90 * 86400000;
  const activities = [{ id: "1", start_date: "2026-12-01T12:00:00Z" }, { id: "2", start_date: null }];
  const data = {
    "1": [
      { segment_id: 1, start_date: new Date(cutoff - 1).toISOString(), elapsed_time: 10 },
      { segment_id: 1, start_date: new Date(cutoff).toISOString(), elapsed_time: 90 },
      { segment_id: 1, elapsed_time: 80 },
      { segment_id: 1, start_date: new Date(now).toISOString(), elapsed_time: 70 },
      { segment_id: 1, start_date: new Date(now + 1).toISOString(), elapsed_time: 5 }
    ],
    "2": [{ segment_id: 1, elapsed_time: 1 }, { segment_id: 1, start_date: "invalid", elapsed_time: 2 }]
  };
  assert.equal(buildSegmentAttempts(data, activities)[0].attempts.length, 7);
  const [row] = buildSegmentAttempts(data, activities, null, { from: cutoff, through: now });
  assert.equal(row.attempts.length, 3);
  assert.equal(row.bestTime, 70);
  assert.equal(row.lastDate, new Date(now).toISOString());
  const weekday = String((new Date(activities[0].start_date).getDay() + 6) % 7);
  const [december] = buildSegmentAttempts(data, activities, null, { from: cutoff, through: now, year: "2026", weekday });
  assert.equal(december.attempts.length, 1);
  assert.equal(december.bestTime, 80);
  assert.deepEqual(buildSegmentAttempts(data, activities, null, { from: cutoff, through: now, year: "2025" }), []);
});

test("yearly bests choose the fastest matching attempt and preserve its bike and activity", () => {
  const activities = [
    { id: "1", gear_id: "b1", start_date: "2026-03-01T10:00:00" },
    { id: "2", gear_id: "b2", start_date: "2026-04-01T10:00:00" },
    { id: "3", gear_id: "b1", start_date: "2025-03-01T10:00:00" },
    { id: "4", start_date: null }
  ];
  const data = {
    "1": [{ segment_id: 1, elapsed_time: 80 }, { segment_id: 1, elapsed_time: 70 }],
    "2": [{ segment_id: 1, elapsed_time: 60 }],
    "3": [{ segment_id: 1, elapsed_time: 90 }],
    "4": [{ segment_id: 1, elapsed_time: 10 }, { segment_id: 1, start_date: "invalid", elapsed_time: 5 }, { segment_id: 1, start_date: "2024-01-01T10:00:00", elapsed_time: 0 }]
  };
  const attempts = buildSegmentAttempts(data, activities)[0].attempts;
  const bests = bestSegmentAttemptsByYear(attempts);
  assert.deepEqual(bests.map(({ year, attempt }) => [year, attempt.elapsed, attempt.activity.id, attempt.activity.gear_id]), [
    [2026, 60, "2", "b2"], [2025, 90, "3", "b1"]
  ]);
  const bikeBests = bestSegmentAttemptsByYear(filterSegmentAttempts(attempts, { bike: "b1" }));
  assert.deepEqual(bikeBests.map(({ year, attempt }) => [year, attempt.elapsed]), [[2026, 70], [2025, 90]]);
  assert.deepEqual(bestSegmentAttemptsByYear(filterSegmentAttempts(attempts, { year: "2024" })), []);
});

test("bike bests compare matching efforts, including missing dates, bikes and times", () => {
  const activities = [
    { id: "1", gear_id: "b1", start_date: "2026-03-01T10:00:00" },
    { id: "2", gear_id: "b2", start_date: "2025-03-01T10:00:00" },
    { id: "3", gear_id: "b3" },
    { id: "4" }
  ];
  const data = {
    "1": [{ segment_id: 1, elapsed_time: 80 }, { segment_id: 1, elapsed_time: 60 }],
    "2": [{ segment_id: 1, elapsed_time: 70 }, { segment_id: 1, start_date: "invalid", elapsed_time: 50 }],
    "3": [{ segment_id: 1, elapsed_time: 0 }],
    "4": [{ segment_id: 1, elapsed_time: 90 }]
  };
  const attempts = buildSegmentAttempts(data, activities)[0].attempts;
  assert.deepEqual(bestSegmentAttemptsByBike(attempts).map(({ bikeId, attempt }) => [bikeId, attempt?.elapsed ?? null, attempt?.activity.id ?? null]), [
    ["b1", 60, "1"], ["b2", 50, "2"], ["b3", null, null], [null, 90, "4"]
  ]);
  assert.deepEqual(bestSegmentAttemptsByBike(filterSegmentAttempts(attempts, { year: "2025" })).map(({ bikeId, attempt }) => [bikeId, attempt.elapsed]), [["b2", 70]]);
  assert.deepEqual(bestSegmentAttemptsByBike(filterSegmentAttempts(attempts, { bike: "none" })).map(({ bikeId, attempt }) => [bikeId, attempt.elapsed]), [[null, 90]]);
});

test("yearly and bike summaries keep the ten fastest attempts, best first", () => {
  const activities = [{ id: "1", gear_id: "b1", start_date: "2026-03-01T10:00:00" }, { id: "2", gear_id: "b2", start_date: "2025-03-01T10:00:00" }];
  const data = {
    "1": Array.from({ length: 12 }, (_, i) => ({ segment_id: 1, elapsed_time: 120 - i })),
    "2": [{ segment_id: 1, elapsed_time: 5 }]
  };
  const attempts = buildSegmentAttempts(data, activities)[0].attempts;
  const [y2026, y2025] = bestSegmentAttemptsByYear(attempts);
  assert.deepEqual(y2026.top.map(a => a.elapsed), [109, 110, 111, 112, 113, 114, 115, 116, 117, 118]);
  assert.equal(y2026.attempt.elapsed, 109);
  assert.equal(y2025.top.length, 1);
  assert.equal(y2026.tries, 12);
  const [b1, b2] = bestSegmentAttemptsByBike(attempts);
  assert.equal(b1.top.length, 10);
  assert.equal(b1.tries, 12);
  assert.equal(b1.attempt.elapsed, 109);
  assert.deepEqual(b2.top.map(a => a.elapsed), [5]);
});

test("segment type classifies by signed average grade and filters the list", () => {
  const activities = [{ id: "1", start_date: "2024-01-01T10:00:00" }];
  const data = { "1": [
    { segment_id: 1, average_grade: 5 }, { segment_id: 2, average_grade: -2 }, { segment_id: 3, average_grade: 1.9 },
    { segment_id: 4, average_grade: -1.9 }, { segment_id: 5, average_grade: 2 }, { segment_id: 6 }
  ] };
  const ids = type => buildSegmentAttempts(data, activities, null, { type }).map(r => r.id).sort();
  assert.deepEqual(ids("climb"), ["1", "5"]);
  assert.deepEqual(ids("descent"), ["2"]);
  assert.deepEqual(ids("flat"), ["3", "4"]);
  assert.equal(ids("all").length, 6);
  assert.equal(buildSegmentAttempts(data, activities)[5].type, null);
});

test("tries count every dated attempt, including untimed ones, and capture elevation gain", () => {
  const activities = [{ id: "1", gear_id: "b1", start_date: "2026-03-01T10:00:00" }];
  const data = { "1": [{ segment_id: 1, elapsed_time: 50, moving_time: 45, elevation_gain: 30 }, { segment_id: 1, elapsed_time: 0 }] };
  const [row] = buildSegmentAttempts(data, activities);
  assert.equal(row.elevationGain, 30);
  assert.deepEqual(row.attempts.map(a => a.moving), [45, null]);
  assert.equal(bestSegmentAttemptsByYear(row.attempts)[0].tries, 2);
  assert.equal(bestSegmentAttemptsByBike(row.attempts)[0].tries, 2);
});

test("filterSegmentRanges applies optional distance and best-time bounds", () => {
  const rows = [{ distance: 500, bestTime: 60 }, { distance: 2000, bestTime: 300 }, { distance: 0, bestTime: null }];
  assert.equal(filterSegmentRanges(rows).length, 3);
  assert.deepEqual(filterSegmentRanges(rows, { minDistance: 1000 }), [rows[1]]);
  assert.deepEqual(filterSegmentRanges(rows, { maxDistance: 1000, maxTime: 120 }), [rows[0]]);
  assert.deepEqual(filterSegmentRanges(rows, { minTime: 100, maxTime: 400 }), [rows[1]]);
});

test("buildYearComparison counts bike, swim and walk activities per period", () => {
  const now = new Date(2026, 5, 15);
  const acts = [
    { start_date: new Date(2026, 1, 1).toISOString(), sport_type: "Ride" },
    { start_date: new Date(2026, 1, 2).toISOString(), sport_type: "Swim" },
    { start_date: new Date(2025, 1, 1).toISOString(), sport_type: "Walk" },
    { start_date: new Date(2025, 1, 2).toISOString(), sport_type: "Walk" }
  ];
  const { sports } = buildYearComparison(acts, now);
  assert.deepEqual(sports, [
    { sport: "Ride", current: 1, previous: 0 },
    { sport: "Swim", current: 1, previous: 0 },
    { sport: "Walk", current: 0, previous: 2 }
  ]);
});
