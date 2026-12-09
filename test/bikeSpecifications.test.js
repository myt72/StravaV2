const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("specification panel filters bike types and shows configured fields side by side", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }
  });

  try {
    const { default: BikeSpecifications, BikeSpecificationsTable, bikeMatchesSpecificationType } = await server.ssrLoadModule("/src/components/BikeSpecifications.jsx");
    const bikes = [
      { gid: "b1", name: "Road bike", type: "road" },
      { gid: "b2", name: "Trail", type: "Hard Tail" },
      { gid: "b3", name: "Suspension", type: "full-suspension", isRetired: true },
      { gid: "b4", name: "Mystery", type: "unknown" }
    ];
    assert.deepEqual(bikes.filter(b => bikeMatchesSpecificationType(b, "all")).map(b => b.gid), ["b1", "b2", "b3", "b4"]);
    assert.deepEqual(bikes.filter(b => bikeMatchesSpecificationType(b, "mountain-group")).map(b => b.gid), ["b2", "b3"]);
    assert.deepEqual(bikes.filter(b => bikeMatchesSpecificationType(b, "type:road")).map(b => b.gid), ["b1"]);
    assert.equal(bikeMatchesSpecificationType({ type: "full sus" }, "mountain-group"), true);
    const panel = renderToStaticMarkup(React.createElement(BikeSpecifications, { bikes }));
    assert.match(panel, /<option value="all" selected="">All<\/option>/);
    assert.match(panel, /Mountain Bike \(all\)/);
    assert.match(panel, /Loading bike specifications/);
    const definitions = { details: [{ id: "brand", label: "Brand" }], components: [{ id: "fork", label: "Fork" }], geometry: [{ id: "angle", label: "Angle" }] };
    const results = {
      b1: { data: { definitions, values: { details: { brand: "Example" }, components: { fork: "Carbon" }, geometry: { angle: "72°" } } } },
      b2: { data: { definitions, values: {} } },
      b3: { error: "Network error" }
    };
    const html = renderToStaticMarkup(React.createElement(BikeSpecificationsTable, { bikes: bikes.slice(0, 3), results }));
    assert.match(html, /Bike details/);
    assert.match(html, /Example/);
    assert.match(html, /Carbon/);
    assert.match(html, /72°/);
    assert.match(html, /Retired/);
    assert.match(html, /Unavailable/);
    assert.match(html, /—/);
    assert.match(html, /href="#\/garage\/b1"/);
    for (const section of ["Bike details", "Components", "Geometry"]) {
      assert.match(html, new RegExp(`<button type="button" aria-expanded="true" aria-controls="[^"]+"><span aria-hidden="true">▾</span> ${section}</button>`));
    }
  } finally {
    await server.close();
  }
});

test("specification summaries count variations, group component makers and exclude missing values", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });
  try {
    const { summarizeSpecifications, BikeSpecificationsTable } = await server.ssrLoadModule("/src/components/BikeSpecifications.jsx");
    const bikes = ["1", "2", "3", "4", "5"].map(gid => ({ gid, name: gid, type: "road" }));
    const definitions = {
      details: [{ id: "frame_material", label: "Frame material" }, { id: "wheel_size", label: "Wheel size" }, { id: "brand", label: "Brand" }],
      components: [{ id: "derailleur", label: "Derailleur" }, { id: "brakes", label: "Brakes" }],
      geometry: []
    };
    const data = (details, components) => ({ data: { definitions, values: { details, components } } });
    const results = {
      1: data({ frame_material: "Carbon", wheel_size: "700c", brand: "Trek" }, { derailleur: "Shimano GRX", brakes: "SRAM Rival" }),
      2: data({ frame_material: " carbon ", wheel_size: "700C", brand: "Trek" }, { derailleur: "SHIMANO Ultegra", brakes: "Shimano XT" }),
      3: data({ frame_material: "Steel", wheel_size: "650b", brand: "Trek" }, { derailleur: "SRAM Rival", brakes: "" }),
      4: data({ frame_material: "", wheel_size: "", brand: "Trek" }, { derailleur: " SRAM AXS " }),
      5: { error: "Unavailable" }
    };
    const summary = summarizeSpecifications(bikes, results, definitions);
    const counts = id => summary.find(row => row.id === id)?.groups.map(group => [group.label, group.count]);
    assert.deepEqual(counts("frame_material"), [["Carbon", 2], ["Steel", 1]]);
    assert.deepEqual(counts("wheel_size"), [["700c", 2], ["650b", 1]]);
    assert.deepEqual(counts("derailleur"), [["Shimano", 2], ["SRAM", 2]]);
    assert.deepEqual(counts("brakes"), [["Shimano", 1], ["SRAM", 1]]);
    assert.equal(counts("brand"), undefined);
    assert.equal(summarizeSpecifications(bikes.slice(0, 2), results, definitions).some(row => row.id === "derailleur"), false);
    const html = renderToStaticMarkup(React.createElement(BikeSpecificationsTable, { bikes, results }));
    assert.match(html, /At a glance/);
    assert.match(html, /2 of 5/);
    assert.match(html, /missing or unavailable values are not counted/);
  } finally {
    await server.close();
  }
});

test("Garage starts with specifications hidden next to the current bikes heading", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "garage-specifications-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer?.endsWith("/views/Garage.jsx")) return;
        if (source === "../context/AppData.jsx") return "\0spec-data";
        if (source === "../components/BikeTimeline.jsx" || source === "../components/BikeMilestones.jsx") return "\0spec-placeholder";
      },
      load(id) {
        if (id === "\0spec-data") return "export const useAppData = () => globalThis.specGarageFixture; export const filenameOf = () => ''; export const focusPosition = () => '';";
        if (id === "\0spec-placeholder") return "export default () => null;";
      }
    }]
  });
  const activity = { id: "1", gear_id: "b1", sport_type: "Ride", bike_type: "road", start_date: "2024-01-01T12:00:00", distance: 1000, moving_time: 100, total_elevation_gain: 10 };
  global.specGarageFixture = {
    raw: { activities: [activity] },
    filtered: {
      activities: [activity], gearDetails: { b1: { name: "Bike one", bike_type: "road" } },
      gearTotals: { b1: { distance: 1000, elevation: 10, count: 1, moving_time: 100 } },
      bikeYearStats: { b1: { 2024: { distance: 1000 } } }
    },
    getCoverPhoto: () => ({}), gearName: () => "Bike one"
  };
  try {
    const { default: Garage } = await server.ssrLoadModule("/src/views/Garage.jsx");
    const html = renderToStaticMarkup(React.createElement(Garage, { route: { segments: ["garage"] } }));
    assert.match(html, /Current \(1\)<\/h2><button[^>]*aria-expanded="false"[^>]*>Show bike specifications/);
    assert.doesNotMatch(html, /id="bike-specifications"/);
  } finally {
    delete global.specGarageFixture;
    await server.close();
  }
});
