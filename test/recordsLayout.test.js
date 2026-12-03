const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Records places climbing week in Activities and longest rides after all records", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "records-layout-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer?.endsWith("/views/Records.jsx")) return;
        if (source === "../context/AppData.jsx") return "\0records-layout-data";
        if (source === "../context/Units.jsx") return "\0records-layout-units";
      },
      load(id) {
        if (id === "\0records-layout-data") return "export const useAppData = () => globalThis.recordsFixture;";
        if (id === "\0records-layout-units") return "export const useUnits = () => globalThis.recordsUnits;";
      }
    }]
  });
  global.recordsUnits = (await import("../client/src/lib/units.js")).METRIC;
  global.recordsFixture = {
    filtered: { activities: [], segmentData: {} },
    insights: { highlights: {
      biggestMileageWeekBike: { name: "Road bike", gid: "b1", distance: 100000, label: "Mileage week" },
      biggestClimbingWeekBike: { name: "Road bike", gid: "b1", elevation: 1200, label: "Climbing week" }
    } },
    gearName: () => "Road bike", excludedSet: new Set(), excludedSegments: [], minEfforts: 10, raw: {}
  };
  try {
    const { default: Records } = await server.ssrLoadModule("/src/views/Records.jsx");
    const html = renderToStaticMarkup(React.createElement(Records));
    const activities = html.indexOf('<section class="record-section" aria-labelledby="records-activities">');
    const climbing = html.indexOf('aria-label="Biggest climbing week"');
    const end = html.indexOf("</section>", activities);
    assert.ok(activities >= 0 && climbing > activities && climbing < end);
    assert.ok(html.indexOf("Longest rides") > end);
    assert.doesNotMatch(html, /Biggest weeks/);
    assert.match(html, /Biggest mileage week/);
    assert.match(html, /1,200 m/);
    assert.match(html, /Climbing week/);
    assert.match(html, /<h1[^>]*>Records<\/h1>/);
    assert.doesNotMatch(html, /Records sections|Segment summary|By distance|By elevation|segments you ride most/);
  } finally {
    delete global.recordsFixture;
    delete global.recordsUnits;
    await server.close();
  }
});
