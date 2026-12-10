const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Matched rides includes excluded segments in every segment view and still respects activity filters", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    plugins: [{
      name: "matched-rides-test-data",
      enforce: "pre",
      resolveId(source, importer) {
        if (source === "../context/AppData.jsx" && importer?.endsWith("/views/Patterns.jsx")) return "\0matched-rides-test-data";
      },
      load(id) {
        if (id === "\0matched-rides-test-data") return "export const useAppData = () => globalThis.matchedRidesTestData;";
      }
    }]
  });
  const activities = [
    { id: "1", sport_type: "Ride", gear_id: "b1", start_date: "2023-01-01T12:00:00" },
    { id: "2", sport_type: "Ride", gear_id: "b1", start_date: "2024-01-01T12:00:00" },
    { id: "3", sport_type: "Ride", gear_id: "b2", start_date: "2023-02-01T12:00:00" },
    { id: "4", sport_type: "Ride", gear_id: "b2", start_date: "2024-02-01T12:00:00" },
    { id: "5", sport_type: "Ride", gear_id: "b3", start_date: "2024-03-01T12:00:00" }
  ];
  const segmentData = Object.fromEntries(activities.map(a => [a.id, [{
    segment_id: a.id === "5" ? 99 : 1,
    segment_name: a.id === "5" ? "Filtered out" : "Excluded climb",
    start_date: a.start_date, distance: 1000, elapsed_time: 100, climb_category: "HC"
  }]]));
  global.matchedRidesTestData = {
    raw: { activities, segmentData, gearDetails: {} },
    filtered: { activities: activities.slice(0, 4) },
    excludedSet: new Set(["1"]),
    status: "ready"
  };
  let period = "all";
  global.localStorage = {
    getItem: key => key === "stravaV2:matchedKind" ? JSON.stringify("segments")
      : key === "stravaV2:matchedPeriod" ? JSON.stringify(period) : null,
    setItem: () => {}
  };
  try {
    const { MatchedRides } = await server.ssrLoadModule("/src/views/Patterns.jsx");
    for (period of ["all", "consistency", "bike", "bikeSpeed"]) {
      const html = renderToStaticMarkup(React.createElement(MatchedRides));
      assert.match(html, /Excluded climb/, `${period} should include the excluded segment`);
      assert.doesNotMatch(html, /Filtered out/, `${period} should respect activity filters`);
      assert.match(html, />Climb category</, `${period} should show the category column`);
      assert.match(html, />HC</, `${period} should show the segment category`);
    }
  } finally {
    delete global.matchedRidesTestData;
    delete global.localStorage;
    await server.close();
  }
});
