const test = require("node:test");
const assert = require("node:assert/strict");

const ride = (date, extra = {}) => ({
  start_date: `${date}T12:00:00`, sport_type: "Ride",
  distance: 0, total_elevation_gain: 0, ...extra
});

test("bike recap counts only the selected year's rides, including unmapped rides", async () => {
  const { yearBikeRides, yearBikeTotals } = await import("../client/src/lib/yearBike.js");
  const rides = yearBikeRides([
    ride("2026-02-01", { distance: 2000, moving_time: 300, total_elevation_gain: 30 }),
    ride("2026-01-01", { distance: 1000, moving_time: 600, total_elevation_gain: 50, summary_polyline: "??_ibE_ibE" }),
    ride("2026-03-01", { distance: -1, moving_time: null, total_elevation_gain: NaN }),
    ride("2025-01-01", { distance: 9999 }),
    ride("invalid", { distance: 9999 }),
    ride("2026-01-01", { sport_type: "Walk", distance: 9999 })
  ], 2026);
  assert.equal(rides.length, 3);
  assert.ok(rides[0].path);
  assert.equal(rides[1].path, "");
  assert.deepEqual(yearBikeTotals(rides), [
    { distance: 0, movingTime: 0, elevation: 0 },
    { distance: 1000, movingTime: 600, elevation: 50 },
    { distance: 3000, movingTime: 900, elevation: 80 },
    { distance: 3000, movingTime: 900, elevation: 80 }
  ]);
});

test("bike recap traces ten rides per second and fades completed batches until finished", async () => {
  const { yearBikeFrame, yearBikeRouteColor } = await import("../client/src/lib/yearBike.js");
  assert.deepEqual(yearBikeFrame(0, 21), { count: 0, progress: 0 });
  assert.deepEqual(yearBikeFrame(50, 21), { count: 0, progress: 0.5 });
  assert.deepEqual(yearBikeFrame(1000, 21), { count: 10, progress: 0 });
  assert.deepEqual(yearBikeFrame(1050, 21), { count: 10, progress: 0.5 });
  assert.deepEqual(yearBikeFrame(2100, 21), { count: 21, progress: 0 });
  assert.deepEqual(yearBikeFrame(5000, 21), { count: 21, progress: 0 });
  assert.deepEqual(yearBikeFrame(50, 0), { count: 0, progress: 0 });
  assert.equal(yearBikeFrame(16699, 167).count, 166);
  assert.deepEqual(yearBikeFrame(16700, 167), { count: 167, progress: 0 });
  assert.equal(yearBikeRouteColor(0, 10, 41), "current");
  assert.equal(yearBikeRouteColor(19, 19, 41), "current");
  assert.equal(yearBikeRouteColor(19, 20, 41), "past");
  assert.equal(yearBikeRouteColor(20, 20, 41), "current");
  assert.equal(yearBikeRouteColor(20, 39, 41), "current");
  assert.equal(yearBikeRouteColor(20, 40, 41), "past");
  assert.equal(yearBikeRouteColor(0, 41, 41), "current");
  assert.equal(yearBikeRouteColor(0, 20, 20), "current");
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

test("tile averages use elapsed calendar time or the complete selected year", async () => {
  const { yearEndPeriodCount } = await import("../client/src/lib/yearEnd.js");
  const now = new Date(2024, 1, 29, 12);
  assert.equal(yearEndPeriodCount(2024, "monthly", now), 2);
  assert.equal(yearEndPeriodCount(2024, "weekly", now), 60 / 7);
  assert.equal(yearEndPeriodCount(2023, "monthly", now), 12);
  assert.equal(yearEndPeriodCount(2023, "weekly", now), 365 / 7);
  assert.equal(yearEndPeriodCount(2025, "monthly", now), 0);
  assert.equal(yearEndPeriodCount(2024, "monthly", new Date(2024, 0, 1)), 1 / 31);
});

test("background routes favor longer landscape rides and avoid immediate repeats", async () => {
  const { yearEndRoutes, randomRouteIndex } = await import("../client/src/lib/yearEndBackground.js");
  const landscape = "??_ibE_seK~hbE_ibE";
  const routes = yearEndRoutes([
    ride("2026-03-01", { name: "Long ride", distance: 160934, summary_polyline: landscape }),
    ride("2026-02-01", { name: "Short ride", distance: 16093, summary_polyline: "??_ibE_ibE~hbE_seK" }),
    ride("2026-01-01", { summary_polyline: "??_}hQ_ibE_ibE~hbE" }),
    ride("2025-01-01", { summary_polyline: landscape }),
    ride("2026-01-01", { summary_polyline: "invalid" }),
    ride("2026-01-01", { sport_type: "Walk", summary_polyline: landscape })
  ], 2026);
  assert.equal(routes.length, 2);
  assert.deepEqual(routes.map(route => route.name), ["Long ride", "Short ride"]);
  assert.ok(routes[0].weight > routes[1].weight);
  assert.equal(randomRouteIndex(routes, -1, () => 0), 0);
  assert.equal(randomRouteIndex(routes, -1, () => 0.999), 1);
  assert.equal(randomRouteIndex(routes, 0, () => 0), 1);
  assert.equal(randomRouteIndex([], -1, () => 0), -1);
  assert.equal(randomRouteIndex([routes[0]], 0, () => 0), 0);
  const duplicate = yearEndRoutes([ride("2026-01-01", { name: "Older", summary_polyline: landscape }), ride("2026-01-02", { name: "Newer", summary_polyline: landscape })], 2026);
  assert.equal(duplicate.length, 1);
  assert.equal(duplicate[0].name, "Newer");
  assert.equal(yearEndRoutes([ride("2026-01-01", { summary_polyline: landscape })], 2026)[0].name, "Ride");
  const fallback = yearEndRoutes([
    ride("2026-01-01", { summary_polyline: landscape }),
    ride("2026-01-02", { summary_polyline: "??_}hQ_ibE_ibE~hbE" })
  ], 2026);
  assert.equal(fallback.length, 2);
  assert.equal(fallback.filter(route => route.landscape).length, 1);
  const coordinates = routes[0].path.match(/[\d.]+/g).map(Number);
  assert.ok(coordinates.every((value, index) => value >= 0 && value <= (index % 2 ? 112.5 : 200)));
});

test("year-end renders previous activity series with a dynamic legend", async () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const path = require("node:path");
  const { createServer } = await import("vite");
  const year = new Date().getFullYear();
  global.yearEndFixture = {
    activities: [ride(`${year}-01-01`, { name: "Sunrise ride", distance: 10000, summary_polyline: "??_ibE_seK~hbE_ibE" }), ride(`${year - 1}-01-01`, { distance: 20000 })]
  };
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    plugins: [{
      name: "year-end-comparison-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer?.endsWith("/views/YearEnd.jsx")) return;
        if (source === "../context/AppData.jsx") return "\0year-end-data";
        if (source === "../context/Units.jsx") return "\0year-end-units";
        if (source === "../components/GarminContext.jsx") return "\0year-end-garmin";
      },
      load(id) {
        if (id === "\0year-end-data") return "export const useAppData = () => ({ raw: globalThis.yearEndFixture, gearName: () => 'Bike' });";
        if (id === "\0year-end-units") return "export const useUnits = () => ({ system: 'metric', fmtDistance: n => `${n} m`, fmtElevation: n => `${n} m` });";
        if (id === "\0year-end-garmin") return "export const useGarminData = () => ({ data: null }); export const GarminDataContent = () => null;";
      }
    }]
  });
  try {
    const { default: YearEnd } = await server.ssrLoadModule("/src/views/YearEnd.jsx");
    const html = renderToStaticMarkup(React.createElement(YearEnd));
    assert.match(html, /class="year-end-top year-end-top-routes".*class="year-end-chart".*<\/section><\/div><div class="year-end-grid"><section class="year-end-stages"/);
    assert.match(html, /class="year-end-route-background"[^>]*aria-hidden="true"/);
    assert.match(html, new RegExp(`class="year-end-route-caption".*Sunrise ride.*· ${year}`));
    assert.match(html, /aria-label="Background".*aria-pressed="true">Routes<\/button>.*aria-pressed="false">Art<\/button>/);
    assert.doesNotMatch(html, />Change route<\/button>/);
    assert.match(html, new RegExp(`class="year-end-legend".*?${year - 1}`));
    assert.match(html, new RegExp(`${year - 1}: Jan 20000 m`));
    assert.match(html, /class="year-end-chart-comparison"/);
    assert.match(html, /a month/);
    global.yearEndFixture.activities = [
      ride(`${year}-01-01`, { distance: 10000, summary_polyline: "invalid" }),
      ride(`${year - 1}-01-01`, { summary_polyline: "??_ibE_seK~hbE_ibE" }),
      ride(`${year}-02-01`, { sport_type: "Swim", summary_polyline: "??_ibE_seK~hbE_ibE" })
    ];
    const unmappedHtml = renderToStaticMarkup(React.createElement(YearEnd));
    assert.match(unmappedHtml, new RegExp(`No mapped rides for ${year}`));
    assert.doesNotMatch(unmappedHtml, /class="year-end-route-background"/);
    assert.doesNotMatch(unmappedHtml, /class="year-end-route-caption"/);
    global.yearEndFixture.activities = [ride(`${year}-01-01`, { distance: 10000 })];
    const emptyHtml = renderToStaticMarkup(React.createElement(YearEnd));
    assert.match(emptyHtml, /no data/);
    assert.doesNotMatch(emptyHtml, /class="year-end-chart-comparison"/);
  } finally {
    delete global.yearEndFixture;
    await server.close();
  }
});
