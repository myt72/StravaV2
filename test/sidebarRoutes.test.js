const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");

test("dashboard routes remain accessible while their sidebar links are hidden", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.join(__dirname, "../client/vite.config.mjs"),
    root: path.join(__dirname, "../client"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    plugins: [{
      name: "sidebar-routes-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (importer?.endsWith("/App.jsx") && source === "./context/AppData.jsx") return "\0sidebar-data";
        if (importer?.endsWith("/components/Shell.jsx") && source === "../context/AppData.jsx") return "\0sidebar-data";
      },
      load(id) {
        if (id === "\0sidebar-data") return 'export const useAppData = () => ({ status: "loading" }); export const DATE_RANGES = [];';
      }
    }]
  });
  global.window = { location: { hash: "" }, matchMedia: () => ({ matches: false }) };
  global.localStorage = { getItem: () => null, setItem: () => {} };
  try {
    const { default: App } = await server.ssrLoadModule("/src/App.jsx");
    const { navFor, visibleNavFor } = await server.ssrLoadModule("/src/components/Shell.jsx");
    for (const [hash, label] of [["#/dashboard", "Dashboard"], ["#/dashboard-explore", "Dashboard 2"]]) {
      global.window.location.hash = hash;
      const html = renderToStaticMarkup(React.createElement(App));
      assert.match(html, new RegExp(`<main[^>]*aria-label="${label}"`));
      assert.doesNotMatch(html, /href="#\/dashboard(?:-explore)?"/);
      assert.match(html, /href="#\/overview"/);
      assert.match(html, /aria-label="Refresh Data"/);
      assert.ok(html.indexOf("Refresh Data") < html.indexOf(">Theme</span>"));
    }
    for (const theme of ["default", "severance"]) {
      assert.ok(navFor(theme).some(item => item.id === "dashboard"));
      assert.ok(navFor(theme).some(item => item.id === "dashboard-explore"));
      assert.ok(navFor(theme).some(item => item.id === "year-end"));
      assert.ok(visibleNavFor(theme, new Date(2026, 11, 1)).some(item => item.id === "year-end"));
      assert.ok(visibleNavFor(theme, new Date(2026, 0, 1)).some(item => item.id === "year-end"));
      assert.ok(visibleNavFor(theme, new Date(2026, 5, 1)).some(item => item.id === "year-end"));
    }
    global.window.location.hash = "#/year-end";
    assert.match(renderToStaticMarkup(React.createElement(App)), /<main[^>]*aria-label="Year in Review"/);
  } finally {
    delete global.window;
    delete global.localStorage;
    await server.close();
  }
});
