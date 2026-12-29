const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

test("engagement chart shows newest years first while retaining chronological month and week charts", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  });
  try {
    const { engagementChartData } = await server.ssrLoadModule("/src/views/EngagementPanel.jsx");
    const periods = [
      { label: "2025", kudos: 12, kudosPerActivity: 6 },
      { label: "2024", kudos: 8, kudosPerActivity: 4 },
      { label: "2023", kudos: 5, kudosPerActivity: 1 }
    ];
    assert.deepEqual(engagementChartData(periods, "year", "kudos", false), [
      { label: "2025", value: 12 }, { label: "2024", value: 8 }, { label: "2023", value: 5 }
    ]);
    assert.deepEqual(engagementChartData(periods, "year", "kudos", true).map(p => p.value), [6, 4, 1]);
    for (const period of ["month", "week"]) {
      assert.deepEqual(engagementChartData(periods, period, "kudos", false).map(p => p.label), ["2023", "2024", "2025"]);
    }
    assert.equal(periods[0].label, "2025");
  } finally {
    await server.close();
  }
});
