const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("Segments keeps excluded segments in the summary and list but excludes them from distance and elevation", async () => {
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
        if (source === "../context/AppData.jsx" && /\/views\/(Segments|SegmentPanels)\.jsx$/.test(importer || "")) return "\0segments-test-app-data";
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
      "1": [{ segment_id: 1, segment_name: "Records excluded", elapsed_time: 60, distance: 2000, elevation_gain: 150, pr_rank: 1, climb_category: "2" }],
      "2": [{ segment_id: 2, segment_name: "Other bike", elapsed_time: 70 }]
    } },
    filtered: { activities: [activities[0]], segmentData: { "1": [{ segment_id: 1, segment_name: "Records excluded", elapsed_time: 60, distance: 2000, elevation_gain: 150, pr_rank: 1, climb_category: "2" }] } },
    excludedSet: new Set(["1"]),
    excludedSegments: ["1"],
    minEfforts: 1,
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
    assert.match(list, /Tracked segments/);
    assert.doesNotMatch(list, /Most attempted/);
    assert.doesNotMatch(list, /Most PRs|No segment data available in the current view/);
    assert.match(list, /kpi-label">PRs<\/div>/);
    assert.match(list, /By distance/);
    assert.match(list, /By elevation/);
    assert.match(list, />Climb category</);
    assert.match(list, />Cat 2</);
    assert.match(list, /<th class="c" scope="col"><button type="button">Climb category/);
    assert.match(list, /<td class="c">Cat 2<\/td>/);
    assert.doesNotMatch(list, /Restore segment 1|>Exclude<\/button>/);
    assert.match(list, /<option value="2024">2024<\/option>/);
    assert.doesNotMatch(list, /Other bike|<option value="2023">/);
    const detail = render(["segments", "1"]);
    assert.match(detail, /Attempts on Records excluded/);
    assert.match(detail, /class="segment-yearly-efforts".*Best efforts by year on Records excluded.*Moving time.*Bike/);
    global.segmentsTestData.raw.segmentDetails = { "1": { checkedAt: "x", status: "skipped", reason: "HTTP 597" } };
    assert.match(render(["segments", "1"]), /request returned HTTP 597/);
    global.segmentsTestData.raw.segmentDetails["1"].distance = 100;
    assert.match(render(["segments", "1"]), /showing previously cached details/);
    delete global.segmentsTestData.raw.segmentDetails;
    assert.match(detail, /Strava: length × avg grade &gt; 32,000/);
    assert.doesNotMatch(detail, /avg grade &gt; 8,000/);
    for (const [category, label, threshold] of [["4", "Cat 4", "8,000"], ["3", "Cat 3", "16,000"], ["1", "Cat 1", "64,000"], ["HC", "HC", "80,000"]]) {
      global.segmentsTestData.raw.segmentData["1"][0].climb_category = category;
      const html = render(["segments", "1"]);
      assert.match(html, new RegExp(`>${label}<`));
      assert.match(html, new RegExp(`avg grade &gt; ${threshold}`));
    }
    global.segmentsTestData.raw.segmentData["1"][0].climb_category = null;
    assert.doesNotMatch(render(["segments", "1"]), /Strava: length × avg grade/);
    assert.match(render(["segments"]), /<td class="c"><\/td>/);
    global.segmentsTestData.raw.segmentData["1"][0].climb_category = "2";
    const { default: SegmentPanels } = await server.ssrLoadModule("/src/views/SegmentPanels.jsx");
    for (const tab of ["distance", "elevation"]) {
      const excluded = renderToStaticMarkup(React.createElement(SegmentPanels, { tab }));
      assert.match(excluded, /Restore segment 1/);
      assert.doesNotMatch(excluded, />Records excluded<\/a>/);
      global.segmentsTestData.excludedSet = new Set();
      const included = renderToStaticMarkup(React.createElement(SegmentPanels, { tab }));
      assert.match(included, />Records excluded<\/a>/);
      assert.match(included, />Exclude<\/button>/);
      assert.match(included, />Climb category</);
      assert.match(included, />Cat 2</);
      global.segmentsTestData.excludedSet = new Set(["1"]);
    }
    const efforts = [[3, "Below threshold", 349], [4, "At threshold", 350], [5, "Above threshold", 351]]
      .flatMap(([segment_id, segment_name, count]) => Array.from({ length: count }, () => ({ segment_id, segment_name, elapsed_time: 60 })));
    global.segmentsTestData.raw.segmentData = { "1": efforts };
    global.segmentsTestData.filtered.segmentData = { "1": efforts };
    global.sessionStorage.getItem = key => key === "stravaV2:segments:tries" ? JSON.stringify("350") : null;
    const thresholdList = render(["segments"]);
    assert.match(thresholdList, /<option value="250">250\+<\/option><option value="350" selected="">350\+<\/option><option value="500">500\+<\/option>/);
    assert.doesNotMatch(thresholdList, /href="#\/segments\/3"/);
    assert.match(thresholdList, /href="#\/segments\/4"[^>]*>At threshold<\/a>/);
    assert.match(thresholdList, /href="#\/segments\/5"[^>]*>Above threshold<\/a>/);

    const categoryEfforts = [
      [10, "HC", "HC"], [11, "First", "1"], [12, "Second", "2"],
      [13, "Third", "3"], [14, "Fourth", "4"], [15, "No category", null],
      [16, "Unknown category", "invalid"]
    ].map(([segment_id, segment_name, climb_category]) => ({
      segment_id, segment_name, climb_category, elapsed_time: 60, average_grade: 5
    }));
    global.segmentsTestData.raw.segmentData = {
      "1": categoryEfforts,
      "2": [{ segment_id: 17, segment_name: "Earlier HC", climb_category: "HC", elapsed_time: 60, average_grade: 5 }]
    };
    global.segmentsTestData.filtered.activities = activities;
    global.segmentsTestData.watchedSet = new Set(["10"]);
    let filters = { tries: "1" };
    global.sessionStorage.getItem = key => {
      const name = key.replace("stravaV2:segments:", "");
      return Object.hasOwn(filters, name) ? JSON.stringify(filters[name]) : null;
    };
    const categoryList = () => render(["segments"]);
    const hasSegment = (html, id) => html.includes(`href="#/segments/${id}"`);
    const allCategories = categoryList();
    for (const effort of categoryEfforts) assert.ok(hasSegment(allCategories, effort.segment_id));
    filters = { tries: "1", search: "  17  " };
    const idSearch = categoryList();
    assert.ok(hasSegment(idSearch, 17));
    assert.ok(!hasSegment(idSearch, 10));
    filters = { tries: "1", search: "  fIrSt  " };
    const nameSearch = categoryList();
    assert.ok(hasSegment(nameSearch, 11));
    assert.ok(!hasSegment(nameSearch, 17));
    filters = { tries: "1", search: "17", year: "2024" };
    assert.ok(!hasSegment(categoryList(), 17));
    filters = { tries: "1", search: "999" };
    assert.match(categoryList(), /No segment attempts match the current filters/);
    for (const [id, value] of [[10, "HC"], [11, "1"], [12, "2"], [13, "3"], [14, "4"]]) {
      filters = { tries: "1", climbCategory: value };
      const html = categoryList();
      assert.match(html, new RegExp(`<option value="${value}" selected="">`));
      for (const effort of categoryEfforts) assert.equal(hasSegment(html, effort.segment_id), effort.segment_id === id);
    }
    filters = { tries: "1", climbCategory: "none" };
    const noCategory = categoryList();
    assert.ok(hasSegment(noCategory, 15));
    assert.ok(hasSegment(noCategory, 16));
    assert.ok(!hasSegment(noCategory, 10));
    filters = { tries: "1", climbCategory: "HC", year: "2024", watch: "watching" };
    const combined = categoryList();
    assert.ok(hasSegment(combined, 10));
    assert.ok(!hasSegment(combined, 17));
    filters = { tries: "1", climbCategory: "HC", year: "2023", watch: "watching" };
    assert.match(categoryList(), /No segment attempts match the current filters/);

    const now = Date.now();
    global.segmentsTestData.raw.segmentData = {
      "1": [
        { segment_id: 20, segment_name: "Recent", start_date: new Date(now - 86400000).toISOString(), elapsed_time: 120 },
        { segment_id: 20, segment_name: "Recent", start_date: new Date(now - 100 * 86400000).toISOString(), elapsed_time: 20 },
        { segment_id: 21, segment_name: "Old only", start_date: new Date(now - 100 * 86400000).toISOString(), elapsed_time: 30 }
      ]
    };
    global.segmentsTestData.filtered.activities = [activities[0]];
    filters = { tries: "1" };
    assert.ok(hasSegment(categoryList(), 21));
    filters = { tries: "1", last90Days: true };
    const recent = categoryList();
    assert.match(recent, /type="checkbox" checked="".*Last 90 days/);
    assert.ok(hasSegment(recent, 20));
    assert.ok(!hasSegment(recent, 21));
    assert.match(recent, /2m/);
    filters = { tries: "2", last90Days: true };
    assert.match(categoryList(), /No segment attempts match the current filters/);
    filters = { tries: "1", last90Days: true, search: "Old only" };
    assert.match(categoryList(), /No segment attempts match the current filters/);
  } finally {
    delete global.segmentsTestData;
    delete global.sessionStorage;
    await server.close();
  }
});
