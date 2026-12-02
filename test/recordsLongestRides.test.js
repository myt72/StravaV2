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
    server: { middlewareMode: true }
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
    const empty = renderToStaticMarkup(React.createElement(RecordsLongestRides, { ...props, search: "nothing" }));
    assert.match(empty, /No rides match this view/);
  } finally {
    await server.close();
  }
});
