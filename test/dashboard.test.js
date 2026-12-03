const test = require("node:test");
const assert = require("node:assert/strict");

let dashboard, units;
test.before(async () => {
  dashboard = await import("../client/src/lib/dashboard.js");
  units = await import("../client/src/lib/units.js");
});

const ride = (date, distance, extra = {}) => ({ start_date: `${date}T12:00:00`, sport_type: "Ride", distance, moving_time: 3600, total_elevation_gain: 100, ...extra });
const key = date => date && `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

test("dashboard filters use the chosen display units and intersect all constraints", () => {
  const activities = [ride("2024-01-01", 10000, { gear_id: "a" }), ride("2024-01-02", 20000, { gear_id: "b" }), ride("2024-01-03", 15000, { gear_id: "a", sport_type: "Run" })];
  const filters = { type: "Ride", bike: "a", minDistance: "9", maxDistance: "11", minElevation: "90", maxElevation: "110" };
  assert.deepEqual(dashboard.filterDashboardActivities(activities, filters, units.METRIC), [activities[0]]);
  assert.equal(dashboard.filterDashboardActivities(activities, filters, units.IMPERIAL).length, 0);
});

test("calendar periods compare matching previous-year intervals and handle ISO week 53", () => {
  const month = dashboard.dashboardPeriod(new Date(2024, 1, 29), "month");
  assert.deepEqual([key(month.start), key(month.end), key(month.previousStart), key(month.previousEnd)], ["2024-2-1", "2024-3-1", "2023-2-1", "2023-3-1"]);
  const quarter = dashboard.dashboardPeriod(new Date(2024, 10, 5), "quarter");
  assert.deepEqual([key(quarter.start), key(quarter.end), key(quarter.previousStart)], ["2024-10-1", "2025-1-1", "2023-10-1"]);
  const week = dashboard.dashboardPeriod(new Date(2021, 0, 1), "week");
  assert.equal(week.label, "Week 53, 2020");
  assert.equal(week.previousStart, null);
  const normalWeek = dashboard.dashboardPeriod(new Date(2024, 0, 3), "week");
  assert.equal(key(normalWeek.previousStart), "2023-1-2");
});

test("period totals are bounded and longest rides respect their inputs", () => {
  const activities = [ride("2023-12-31", 5000), ride("2024-01-01", 10000), ride("2024-02-01", 20000), ride("2024-02-02", 40000, { sport_type: "Run" }), ride("2023-01-02", 30000)];
  const p = dashboard.dashboardPeriod(new Date(2024, 0, 1), "month");
  assert.equal(dashboard.dashboardTotals(dashboard.inDashboardPeriod(activities, p.start, p.end)).distance, 10000);
  assert.deepEqual(dashboard.dashboardLongestRides(activities, 2024, "year").map(a => a.distance), [20000, 10000]);
  assert.deepEqual(dashboard.dashboardLongestRides(activities, 2024, "winners").map(a => a.distance), [20000, 30000]);
});

test("all-years longest rides returns the top 10 rides, not one winner per year", () => {
  const activities = Array.from({ length: 12 }, (_, i) => ride(`${i < 6 ? 2023 : 2024}-01-${String(i + 1).padStart(2, "0")}`, i + 1));
  activities.push(ride("2024-02-01", 100, { sport_type: "Run" }), ride("2024-02-02", 0), { sport_type: "Ride", start_date: "invalid", distance: 200 });
  assert.deepEqual(dashboard.dashboardLongestRides(activities, "all", "year").map(a => a.distance), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  assert.deepEqual(dashboard.dashboardLongestRides(activities, 2023, "year").map(a => a.distance), [6, 5, 4, 3, 2, 1]);
});

test("annual breakdown selection preserves the year for cross-year weeks", () => {
  const crossYear = dashboard.dashboardBreakdownDate({ weekStart: "2024-12-30" }, "weekly", 2025);
  assert.equal(key(crossYear), "2025-1-1");
  assert.equal(dashboard.dashboardPeriod(crossYear, "week").label, "Week 1, 2025");
  assert.equal(key(dashboard.dashboardBreakdownDate({ monthKey: "2024-02" }, "monthly", 2024)), "2024-2-1");
});

test("dashboard 2 annual trends include empty years and respect the selected year", () => {
  const rows = dashboard.dashboardYearTrend([ride("2019-01-01", 100), ride("2022-05-01", 12000), ride("2024-01-01", 20000), ride("2025-01-01", 5000)], 2024);
  assert.deepEqual(rows.map(row => row.year), [2019, 2020, 2021, 2022, 2023, 2024]);
  assert.deepEqual(rows.map(row => row.distance), [100, 0, 0, 12000, 0, 20000]);
});

test("dashboard 2 milestone measures progress in the displayed unit", () => {
  assert.equal(dashboard.dashboardDistanceMilestone([], units.METRIC), null);
  const metric = dashboard.dashboardDistanceMilestone([ride("2024-01-01", 1250000)], units.METRIC);
  assert.deepEqual(metric, { distance: 1250, target: 2000, progress: 0.25 });
  const exact = dashboard.dashboardDistanceMilestone([ride("2024-01-01", 1000000)], units.METRIC);
  assert.equal(exact.target, 2000);
  assert.equal(exact.progress, 0);
  assert.equal(dashboard.dashboardDistanceMilestone([ride("2024-01-01", 1609340)], units.IMPERIAL).target, 2000);
});
