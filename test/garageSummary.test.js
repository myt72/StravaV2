const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

test("All bikes summary combines status and filters totals by selected type", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });
  const storage = global.localStorage;
  try {
    const { BikeSummary, GarageAnalytics } = await server.ssrLoadModule("/src/views/Garage.jsx");
    const total = { distance: 1609.34, elevation: 0, count: 1, moving_time: 3600, pr_count: 0 };
    const bikes = { rows: [
      { gid: "b1", name: "Road active", type: "road", isRetired: false, total },
      { gid: "b2", name: "Road retired", type: "road", isRetired: true, total },
      { gid: "b3", name: "Trail", type: "hardtail", isRetired: false, total }
    ] };
    global.localStorage = { getItem: key => key === "stravaV2:bikeSummaryCombined" ? "true" : null };
    const activities = [
      { id: 1, gear_id: "b1", start_date: "2025-01-01T12:00:00Z" },
      { id: 2, gear_id: "b2", start_date: "2025-01-02T12:00:00Z" },
      { id: 3, gear_id: "b1", start_date: "2025-01-03T12:00:00Z" },
      { id: 4, gear_id: "b3", start_date: "2025-01-04T12:00:00Z" }
    ];
    const axs = { bikes: ["b1", "b2", "b3"], rides: {
      1: { status: "ok", shifts: 123, seconds: 100, gears: [] },
      2: { status: "ok", shifts: 0, seconds: 100, gears: [] },
      3: { status: "no_data" },
      4: { status: "ok", shifts: 45, seconds: 100, gears: [] }
    } };
    const render = (selectedType, rides = activities, data = axs) => renderToStaticMarkup(
      React.createElement(BikeSummary, { bikes, selectedType, onSelectType() {}, activities: rides, axs: data })
    );
    const filtered = render("road");
    assert.match(filtered, /All bikes summary/);
    assert.match(filtered, /Road active/);
    assert.match(filtered, /Road retired/);
    assert.doesNotMatch(filtered, /Trail/);
    assert.match(filtered, /Total \(2 bikes\)/);
    assert.match(filtered, /Show all bikes/);
    assert.match(filtered, /<tr[^>]*>.*?Road active.*?<td class="r num">123<\/td>/);
    assert.match(filtered, /<tr[^>]*>.*?Road retired.*?<td class="r num">0<\/td>/);
    assert.match(filtered, /<tr class="pinned">.*?Total \(2 bikes\).*?<td class="r num">123<\/td>/);
    const all = render(null);
    assert.match(all, /Total \(3 bikes\)/);
    assert.match(all, /<tr class="pinned">.*?Total \(3 bikes\).*?<td class="r num">168<\/td>/);
    const missing = render("road", activities.filter(a => a.id !== 1));
    assert.match(missing, /<tr[^>]*>.*?Road active.*?<td class="r num">—<\/td>/);
    assert.match(render("road", activities, { ...axs, bikes: ["b1"] }), /<tr[^>]*>.*?Road retired.*?<td class="r num">—<\/td>/);
    assert.match(render("unknown"), /No bikes match this type/);
    global.localStorage = { getItem: key => key === "stravaV2:bikeSummaryRetiredOpen" ? "true" : null };
    assert.match(render("road"), /Active bikes \(1\)/);
    assert.match(render("road"), /Retired bikes \(1\)/);
    assert.match(render("road"), /<tr[^>]*>.*?Road retired.*?<td class="r num">0<\/td>/);
    const comparison = renderToStaticMarkup(React.createElement(GarageAnalytics, {
      activities: [{ sport_type: "Ride", bike_type: "road", distance: 1609.34, moving_time: 3600 }],
      selectedType: null, onSelectType() {}
    }));
    assert.match(comparison, /Bike type comparison/);
    assert.match(comparison, />Miles</);
    assert.doesNotMatch(comparison, /bar-track|Bar metric/);
  } finally {
    global.localStorage = storage;
    await server.close();
  }
});
