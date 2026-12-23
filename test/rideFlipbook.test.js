const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("ride pages are newest first, keep undated rides, and wrap in both directions", async () => {
  const { flipbookRides, flipbookIndex } = await import("../client/src/lib/rideFlipbook.js");
  const activities = [
    { id: 1, sport_type: "Ride", start_date: "2020-01-01" },
    { id: 2, sport_type: "Walk", start_date: "2025-01-01" },
    { id: 3, sport_type: "Ride", start_date: "2024-01-01" },
    { id: 4, sport_type: "Ride" }
  ];
  assert.deepEqual(flipbookRides(activities).map(a => a.id), [3, 1, 4]);
  assert.deepEqual(activities.map(a => a.id), [1, 2, 3, 4]);
  assert.equal(flipbookIndex(0, -1, 3), 2);
  assert.equal(flipbookIndex(2, 1, 3), 0);
  assert.equal(flipbookIndex(0, 1, 0), 0);
});

test("ride sequence identity ignores refreshed data but changes with the ordered ride selection", async () => {
  const { flipbookRideKey, flipbookRides } = await import("../client/src/lib/rideFlipbook.js");
  const activities = [
    { id: 1, sport_type: "Ride", start_date: "2020-01-01", name: "Old" },
    { id: 2, sport_type: "Ride", start_date: "2024-01-01" },
    { id: 3, sport_type: "Walk", start_date: "2025-01-01" }
  ];
  const key = list => flipbookRideKey(flipbookRides(list));
  assert.equal(key(activities), key(activities.map(a => ({ ...a, name: "Updated" }))));
  assert.equal(key(activities), key(activities.filter(a => a.id !== 3)));
  assert.notEqual(key(activities), key(activities.filter(a => a.id !== 1)));
  assert.notEqual(key(activities), key(activities.map(a => a.id === 1 ? { ...a, start_date: "2026-01-01" } : a)));
  assert.notEqual(key([]), key(activities));
});

test("title fitting accounts for stretched height and long unbroken words", async () => {
  const { fitFlipbookTitle } = await import("../client/src/lib/rideFlipbook.js");
  const stage = { clientWidth: 200, clientHeight: 180 };
  let widthFactor = 1;
  const title = {
    style: {},
    clientWidth: 200,
    get scrollHeight() { return Math.ceil(parseInt(this.style.fontSize, 10) * 1.5); },
    get scrollWidth() { return Math.ceil(parseInt(this.style.fontSize, 10) * widthFactor); }
  };
  fitFlipbookTitle(stage, title, 2);
  assert.equal(title.style.fontSize, "60px");
  widthFactor = 8;
  fitFlipbookTitle(stage, title, 2);
  assert.equal(title.style.fontSize, "25px");
  stage.clientWidth = 100;
  title.clientWidth = 100;
  fitFlipbookTitle(stage, title, 2);
  assert.equal(title.style.fontSize, "12px");
});

test("flipbook shows newest ride, route or placeholder, and an empty state", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });
  try {
    const { default: RideFlipbook } = await server.ssrLoadModule("/src/components/RideFlipbook.jsx");
    const rides = [
      { id: 1, name: "Old ride", sport_type: "Ride", start_date: "2020-01-01" },
      { id: 2, name: "New ride", sport_type: "Ride", start_date: "2024-01-01", summary_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" },
      { id: 3, name: "Walk", sport_type: "Walk", start_date: "2025-01-01" }
    ];
    const render = activities => renderToStaticMarkup(React.createElement(RideFlipbook, { activities }));
    const html = render(rides);
    assert.match(html, /New ride/);
    assert.doesNotMatch(html, /Old ride|>Walk</);
    assert.match(html, /<svg[^>]*aria-label="Route for New ride"/);
    assert.match(html, /class="ride-flipbook-art"[^>]*>.*class="ride-flipbook-title"[^>]*style="--ride-title-height-scale:2"[^>]*>New ride<\/strong>.*<svg[^>]*class="ride-flipbook-route"/);
    assert.match(html, /class="ride-flipbook-route-halo"/);
    assert.match(html, /1 of 2 · newest first/);
    assert.match(html, /Flipbook speed/);
    assert.doesNotMatch(html, /Ride display style|>Wheel<\/button>/);
    assert.match(html, /Swipe or use the controls to turn pages/);
    assert.match(render([rides[0]]), /No route available/);
    assert.match(render([rides[2]]), /No rides match/);
  } finally {
    await server.close();
  }
});
