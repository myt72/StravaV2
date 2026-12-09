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
    const { BikeSummary } = await server.ssrLoadModule("/src/views/Garage.jsx");
    const total = { distance: 1609.34, elevation: 0, count: 1, moving_time: 3600, pr_count: 0 };
    const bikes = { rows: [
      { gid: "b1", name: "Road active", type: "road", isRetired: false, total },
      { gid: "b2", name: "Road retired", type: "road", isRetired: true, total },
      { gid: "b3", name: "Trail", type: "hardtail", isRetired: false, total }
    ] };
    global.localStorage = { getItem: key => key === "stravaV2:bikeSummaryCombined" ? "true" : null };
    const render = selectedType => renderToStaticMarkup(React.createElement(BikeSummary, { bikes, selectedType, onSelectType() {} }));
    const filtered = render("road");
    assert.match(filtered, /All bikes summary/);
    assert.match(filtered, /Road active/);
    assert.match(filtered, /Road retired/);
    assert.doesNotMatch(filtered, /Trail/);
    assert.match(filtered, /Total \(2 bikes\)/);
    assert.match(filtered, /Show all bikes/);
    assert.match(render(null), /Total \(3 bikes\)/);
    assert.match(render("unknown"), /No bikes match this type/);
    global.localStorage = { getItem: () => null };
    assert.match(render("road"), /Active bikes \(1\)/);
    assert.match(render("road"), /Retired bikes \(1\)/);
  } finally {
    global.localStorage = storage;
    await server.close();
  }
});
