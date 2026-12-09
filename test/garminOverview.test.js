const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Overview shows the Garmin headline cards above the calendar even with filters", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    plugins: [{
      name: "overview-garmin-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer?.endsWith("/views/Overview.jsx")) return;
        if (source === "../context/AppData.jsx") return "\0overview-data";
        if (source === "../context/Units.jsx") return "\0overview-units";
        if (source === "../components/GarminContext.jsx") return "\0overview-garmin";
      },
      load(id) {
        if (id === "\0overview-data") return "export const useAppData = () => globalThis.overviewFixture;";
        if (id === "\0overview-units") return "export const useUnits = () => globalThis.overviewUnits;";
        if (id === "\0overview-garmin") return "export const GarminData = ({children}) => children(globalThis.overviewDays);";
      }
    }]
  });
  global.localStorage = { getItem: () => null, setItem: () => {} };
  global.overviewUnits = (await import("../client/src/lib/units.js")).METRIC;
  global.overviewDays = [
    { date: "2024-01-01", steps: 12000, floors: 5, moderate: 10, vigorous: 5 },
    { date: "2024-01-02", steps: 8000, floors: 3, moderate: 0, vigorous: 0 }
  ];
  const activity = { id: 1, name: "Ride", start_date: "2024-01-01T12:00:00", sport_type: "Ride", distance: 10000, moving_time: 3600, total_elevation_gain: 100 };
  const now = new Date();
  const historical = { ...activity, id: "12345678901234567", name: "Historic ride", start_date: new Date(now.getFullYear() - 4, now.getMonth(), now.getDate(), 12).toISOString(), summary_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" };
  const noRoute = { ...historical, id: "2", name: "Ride without route", summary_polyline: "" };
  global.overviewFixture = {
    raw: { activities: [historical, noRoute] },
    filtered: { activities: [activity], gearTotals: {}, segmentData: {} },
    insights: {}, primaryMetric: "distance", setPrimaryMetric: () => {}, gearName: () => ""
  };
  try {
    const { default: Overview } = await server.ssrLoadModule("/src/views/Overview.jsx");
    const html = renderToStaticMarkup(React.createElement(Overview));
    const wellness = html.indexOf("Garmin wellness");
    assert.ok(html.indexOf("On this day") >= 0 && html.indexOf("On this day") < wellness);
    assert.match(html, /type="date"/);
    assert.match(html, /https:\/\/www\.strava\.com\/activities\/12345678901234567/);
    assert.match(html, /Historic ride/);
    assert.match(html, /class="on-this-day-rides"/);
    assert.equal((html.match(/class="on-this-day-ride"/g) || []).length, 2);
    assert.equal((html.match(/class="on-this-day-route"/g) || []).length, 1);
    assert.match(html, /Ride without route/);
    assert.match(html, /<dt>Moving time<\/dt>/);
    assert.ok(wellness >= 0 && wellness < html.indexOf("Activity calendar"));
    assert.equal((html.match(/class="card kpi"/g) || []).length, 9);
    assert.match(html, /Average steps \/ day/);
    assert.match(html, /10,000/);
    assert.match(html, /Best day: intensity minutes/);
    assert.match(html, /Weeks with 150\+ intensity min/);
    global.overviewFixture.filtered.activities = [];
    const emptyHtml = renderToStaticMarkup(React.createElement(Overview));
    assert.match(emptyHtml, /No activities match/);
    assert.match(emptyHtml, /Historic ride/);
    assert.match(emptyHtml, /Average steps \/ day/);
  } finally {
    delete global.localStorage;
    delete global.overviewUnits;
    delete global.overviewDays;
    delete global.overviewFixture;
    await server.close();
  }
});
