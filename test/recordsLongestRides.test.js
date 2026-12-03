const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Records longest rides uses supplied filtered activities and searches before ranking", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });


  try {
    const { RecordsLongestRides } = await server.ssrLoadModule("/src/views/Records.jsx");
    const { METRIC } = await import("../client/src/lib/units.js");
    const year = new Date().getFullYear();
    const activities = [
      { id: 1, name: "Long ride", sport_type: "Ride", start_date: `${year}-01-01T12:00:00`, distance: 30000, total_elevation_gain: 100 },
      { id: 2, name: "Morning ride", sport_type: "Ride", start_date: `${year}-02-01T12:00:00`, distance: 20000, total_elevation_gain: 250 },
      { id: 3, name: "Long run", sport_type: "Run", start_date: `${year}-03-01T12:00:00`, distance: 50000 }
    ];
    const props = { activities, units: METRIC, gearName: () => "Road bike", search: "morning" };
    const html = renderToStaticMarkup(React.createElement(RecordsLongestRides, props));
    assert.match(html, /Longest rides/);
    assert.match(html, /Morning ride/);
    assert.match(html, /20\.0 km/);
    assert.match(html, /250 m/);
    assert.doesNotMatch(html, /Long ride|Long run/);
    assert.match(html, /By year/);
    assert.match(html, /Longest rides year/);
    assert.match(html, new RegExp(`<option value="all">ALL</option>.*<option value="${year}" selected="">${year}</option>`));
    const empty = renderToStaticMarkup(React.createElement(RecordsLongestRides, { ...props, search: "nothing" }));
    assert.match(empty, /No rides match this view/);
  } finally {
    await server.close();
  }
});

test("both dashboards default longest rides to the current year with ALL available", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "dashboard-longest-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer?.endsWith("/views/Dashboard.jsx")) return;
        if (source === "../context/AppData.jsx") return "\0dashboard-longest-data";
        if (source === "../components/GarminContext.jsx") return "\0dashboard-longest-garmin";
      },
      load(id) {
        if (id === "\0dashboard-longest-data") return "export const useAppData = () => globalThis.dashboardLongestFixture;";
        if (id === "\0dashboard-longest-garmin") return "export const DashboardGarmin = () => null;";
      }
    }]
  });
  const year = new Date().getFullYear();
  global.dashboardLongestFixture = {
    raw: { activities: [{ id: 1, name: "Current ride", sport_type: "Ride", start_date: `${year}-01-01T12:00:00`, distance: 10000 }, { id: 2, name: "Previous ride", sport_type: "Ride", start_date: `${year - 1}-01-01T12:00:00`, distance: 20000 }], segmentData: {} },
    activityTypes: [], bikes: [], gearName: () => "Bike"
  };
  try {
    const { default: Dashboard } = await server.ssrLoadModule("/src/views/Dashboard.jsx");
    for (const explore of [false, true]) {
      const html = renderToStaticMarkup(React.createElement(Dashboard, { explore }));
      assert.match(html, new RegExp(`<option value="all">ALL</option>.*<option value="${year}" selected="">${year}</option>`));
      const ridesSection = html.slice(html.indexOf('aria-labelledby="dashboard-rides-title"'));
      assert.match(ridesSection, /Current ride/);
      assert.doesNotMatch(ridesSection, /Previous ride/);
    }
  } finally {
    delete global.dashboardLongestFixture;
    await server.close();
  }
});
