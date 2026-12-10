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

test("wheel swipes use direction, distance and speed without consuming vertical scroll or taps", async () => {
  const { wheelSwipe, listenForWheelSwipes } = await import("../client/src/lib/rideFlipbook.js");
  assert.equal(wheelSwipe(49, 100).steps, 0);
  assert.equal(wheelSwipe(-100, 1000).steps, 1);
  assert.ok(wheelSwipe(-100, 100).steps > 1);
  assert.ok(wheelSwipe(300, 100).steps < 0);
  assert.ok(wheelSwipe(-100, 100).delay < wheelSwipe(-100, 1000).delay);
  assert.equal(wheelSwipe(-5000, 100).steps, 8);

  const element = new EventTarget();
  const swipes = [], drags = [];
  const cleanup = listenForWheelSwipes(element, { onSwipe: (...args) => swipes.push(args), onDrag: value => drags.push(value) });
  const point = (x, y) => ({ identifier: 1, clientX: x, clientY: y });
  const touch = (type, touches, changedTouches = touches) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { touches, changedTouches });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };
  touch("touchstart", [point(200, 100)]);
  assert.equal(touch("touchmove", [point(120, 105)]), true);
  assert.equal(touch("touchend", [], [point(100, 105)]), true);
  assert.ok(swipes[0][0] > 0);
  assert.ok(drags.includes(-80));
  assert.equal(drags.at(-1), 0);
  touch("touchstart", [point(100, 100)]);
  assert.equal(touch("touchmove", [point(101, 140)]), false);
  assert.equal(touch("touchend", [], [point(101, 160)]), false);
  touch("touchstart", [point(100, 100)]);
  assert.equal(touch("touchend", [], [point(101, 100)]), false);
  assert.equal(swipes.length, 1);
  cleanup();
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
    assert.match(html, /1 of 2 · newest first/);
    assert.match(html, /Flipbook speed/);
    assert.match(html, /Ride display style/);
    assert.match(html, />Wheel<\/button>/);
    assert.match(render([rides[0]]), /No route available/);
    assert.match(render([rides[2]]), /No rides match/);
  } finally {
    await server.close();
  }
});
