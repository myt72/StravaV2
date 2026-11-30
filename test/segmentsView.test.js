const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Segments shows Records exclusions in the list, year filter and detail while respecting global filters", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    plugins: [{
      name: "segments-test-app-data",
      enforce: "pre",
      resolveId(source, importer) {
        if (source === "../context/AppData.jsx" && importer?.endsWith("/views/Segments.jsx")) return "\0segments-test-app-data";
      },
      load(id) {
        if (id === "\0segments-test-app-data") return "export const useAppData = () => globalThis.segmentsTestData;";
      }
    }]
  });
  const activities = [
    { id: "1", sport_type: "Ride", start_date: "2024-01-01T10:00:00", gear_id: "b1" },
    { id: "2", sport_type: "Ride", start_date: "2023-01-01T10:00:00", gear_id: "b2" }
  ];
  global.segmentsTestData = {
    raw: { activities, segmentData: {
      "1": [{ segment_id: 1, segment_name: "Records excluded", elapsed_time: 60 }],
      "2": [{ segment_id: 2, segment_name: "Other bike", elapsed_time: 70 }]
    } },
    filtered: { activities: [activities[0]] },
    excludedSet: new Set(["1"]),
    watchedSet: new Set(),
    toggleWatchSegment: () => {},
    gearName: id => id
  };
  global.sessionStorage = {
    getItem: key => key === "stravaV2:segments:tries" ? JSON.stringify("1") : null,
    setItem: () => {}
  };
  try {
    const { default: Segments } = await server.ssrLoadModule("/src/views/Segments.jsx");
    const render = segments => renderToStaticMarkup(React.createElement(Segments, { route: { segments } }));
    const list = render(["segments"]);
    assert.match(list, /href="#\/segments\/1"[^>]*>Records excluded<\/a>/);
    assert.match(list, /<option value="2024">2024<\/option>/);
    assert.doesNotMatch(list, /Other bike|<option value="2023">/);
    const detail = render(["segments", "1"]);
    assert.match(detail, /Attempts on Records excluded/);
  } finally {
    delete global.segmentsTestData;
    delete global.sessionStorage;
    await server.close();
  }
});
