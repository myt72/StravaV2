const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

const activity = (gear_id, date, distance, elevation) => ({ gear_id, start_date: date, distance, total_elevation_gain: elevation });

test("milestones rank first crossing by elapsed calendar days and retain unreached bikes", async () => {
  const { buildBikeMilestoneHistory, rankBikeMilestones } = await import("../client/src/lib/bikeMilestones.js");
  const history = buildBikeMilestoneHistory([
    activity("a", "2024-01-11T12:00:00", 600, 40),
    activity("b", "2024-01-01T12:00:00", 300, 10),
    activity("a", "2024-01-01T12:00:00", 400, 60),
    activity("b", "2024-01-03T12:00:00", 500, 60),
    activity("b", "2024-02-01T12:00:00", 100, 0),
    activity("c", "2024-01-01T12:00:00", 200, 200),
    activity("b", null, 1000, 100),
    activity(null, "2024-01-01T12:00:00", 500, 50)
  ]);
  assert.equal(history.undated, 1);
  const byDistance = rankBikeMilestones(history.bikes, "distance", 800);
  assert.deepEqual(byDistance.map(row => [row.gid, row.days, row.activitiesToReach]), [["b", 2, 2], ["a", 10, 2], ["c", null, null]]);
  assert.equal(byDistance[0].totalAtMilestone, 800);
  assert.equal(byDistance[0].totals.distance, 900);
  assert.deepEqual(rankBikeMilestones(history.bikes, "distance", 1000).map(row => [row.gid, row.days]), [["a", 10], ["b", null], ["c", null]]);
  assert.deepEqual(rankBikeMilestones(history.bikes, "elevation", 100).map(row => [row.gid, row.days]), [["c", 0], ["a", 10], ["b", null]]);
  assert.deepEqual(rankBikeMilestones(history.bikes, "count", 2).map(row => [row.gid, row.days]), [["b", 2], ["a", 10], ["c", null]]);
  assert.ok(rankBikeMilestones(history.bikes, "distance", 1001).every(row => row.days === null));
});

test("milestone totals and activity counts stop at the crossing for distance and elevation", async () => {
  const { buildBikeMilestoneHistory, rankBikeMilestones } = await import("../client/src/lib/bikeMilestones.js");
  const history = buildBikeMilestoneHistory([
    activity("a", "2024-01-01T12:00:00", 1000, 10),
    activity("a", "2024-01-11T12:00:00", 1500, 110),
    activity("a", "2024-02-01T12:00:00", 2000, 200),
    activity("b", "2024-01-01T12:00:00", 4000, 300)
  ]);
  for (const [metric, target, total] of [["distance", 2000, 2500], ["elevation", 100, 120]]) {
    const rows = rankBikeMilestones(history.bikes, metric, target);
    const a = rows.find(row => row.gid === "a");
    const b = rows.find(row => row.gid === "b");
    assert.equal(a.totalAtMilestone, total);
    assert.equal(a.days, 10);
    assert.equal(a.activitiesToReach, 2);
    assert.equal(b.days, 0);
    assert.equal(b.activitiesToReach, 1);
  }
});

test("milestone duration handles month ends, leap years and same-day crossings", async () => {
  const { formatMilestoneTime } = await import("../client/src/lib/bikeMilestones.js");
  const date = value => new Date(`${value}T12:00:00`);
  assert.equal(formatMilestoneTime(date("2024-01-31"), date("2024-02-29")), "1 month");
  assert.equal(formatMilestoneTime(date("2024-02-29"), date("2025-03-01")), "1 year 1 day");
  assert.equal(formatMilestoneTime(date("2024-01-01"), date("2024-01-01")), "0 days");
});

test("distance slider snaps near reachable thousand marks without trapping other values", async () => {
  const { snapMilestoneDistance } = await import("../client/src/lib/bikeMilestones.js");
  assert.equal(snapMilestoneDistance(981, 6100), 1000);
  assert.equal(snapMilestoneDistance(1020, 6100), 1000);
  assert.equal(snapMilestoneDistance(1021, 6100), 1021);
  assert.equal(snapMilestoneDistance(1990, 1995), 1990);
  assert.equal(snapMilestoneDistance(1, 500), 1);
});

test("milestone panel presents independent controls and includes recorded bike totals", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });


  try {
    const { default: BikeMilestones, MilestoneTable } = await server.ssrLoadModule("/src/components/BikeMilestones.jsx");
    const activities = [activity("a", "2024-01-01T12:00:00", 1609.34, 20), activity("b", "2024-01-02T12:00:00", 804.67, 10)];
    const html = renderToStaticMarkup(React.createElement(BikeMilestones, { activities, gearName: gid => `Bike ${gid}` }));
    assert.match(html, /Distance \(mi\) milestone slider/);
    assert.match(html, /Elevation \(ft\) milestone slider/);
    assert.match(html, /Activities milestone slider/);
    assert.match(html, /Use bike total as milestone/);
    assert.match(html, /Bike a · 1 mi/);
    assert.match(html, /1 of 2 bikes reached/);
    assert.match(html, /independently of global filters/);
    const { IMPERIAL, METRIC } = await import("../client/src/lib/units.js");
    const rows = [
      { gid: "b", name: "Bike b", first: new Date("2024-01-01T12:00:00"), reached: new Date("2024-01-01T12:00:00"), days: 0, totalAtMilestone: 100, activitiesToReach: 1 },
      { gid: "a", name: "Bike a", first: new Date("2024-01-01T12:00:00"), reached: new Date("2024-01-11T12:00:00"), days: 10, totalAtMilestone: 120, activitiesToReach: 2 }
    ];
    for (const [metric, units, unit] of [["distance", IMPERIAL, "mi"], ["distance", METRIC, "km"], ["elevation", IMPERIAL, "ft"], ["elevation", METRIC, "m"]]) {
      const table = renderToStaticMarkup(React.createElement(MilestoneTable, { reached: rows, metric, units }));
      assert.match(table, new RegExp(`Behind fastest</th><th scope="col">Average \\(${unit}/activity\\)</th><th scope="col">Activities`));
      assert.match(table, new RegExp(`60 ${unit}/activity`));
      assert.match(table, new RegExp(`Bike b</th>.*?100 ${unit}/activity`));
      assert.doesNotMatch(table, /Comparison|bar-track/);
    }
    const countTable = renderToStaticMarkup(React.createElement(MilestoneTable, { reached: rows, metric: "count", units: IMPERIAL }));
    assert.doesNotMatch(countTable, /Average/);
  } finally {
    await server.close();
  }
});

test("Garage places milestone race and timeline before bike cards, closed by default", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "garage-milestone-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (importer?.endsWith("/views/Garage.jsx") && source === "../context/AppData.jsx") return "\0garage-milestone-data";
        if (importer?.endsWith("/views/Garage.jsx") && source === "../components/BikeTimeline.jsx") return "\0garage-milestone-timeline";
      },
      load(id) {
        if (id === "\0garage-milestone-data") return "export const useAppData = () => globalThis.garageMilestoneFixture; export const filenameOf = () => ''; export const focusPosition = () => '';";
        if (id === "\0garage-milestone-timeline") return "import React from 'react'; export default function BikeTimeline() { return React.createElement('h2', null, 'Bikes through time'); }";
      }
    }]
  });
  global.garageMilestoneFixture = {
    raw: { activities: [activity("a", "2024-01-01T12:00:00", 1609.34, 20)] },
    filtered: { activities: [], gearDetails: {}, gearTotals: {}, bikeYearStats: {} },
    gearName: () => "Unfiltered bike"
  };
  try {
    const { default: Garage } = await server.ssrLoadModule("/src/views/Garage.jsx");
    const html = renderToStaticMarkup(React.createElement(Garage, { route: { segments: ["garage"] } }));
    assert.ok(html.indexOf("Bike milestone race") < html.indexOf("Bikes through time"));
    assert.ok(html.indexOf("Bikes through time") < html.indexOf('aria-label="Search bikes"'));
    assert.match(html, /<details class="card collapsible-garage-panel"><summary>Bike milestone race<\/summary><\/details>/);
    assert.match(html, /<details class="card collapsible-garage-panel"><summary>Bikes through time<\/summary><\/details>/);
    assert.doesNotMatch(html, /Unfiltered bike/);
  } finally {
    delete global.garageMilestoneFixture;
    await server.close();
  }
});
