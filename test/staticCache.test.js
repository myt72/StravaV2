const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { staticCacheOptions } = require("../lib/staticCache");

test("static caching keeps mutable data fresh and reuses versioned assets", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "strava-static-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, "dist");
  const publicDir = path.join(root, "public");
  function file(base, name, contents) {
    const target = path.join(base, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
    return target;
  }
  file(dist, "index.html", "page");
  file(dist, "assets/main-1234abcd.js", "script");
  file(dist, "assets/main-1234abcd.css", "styles");
  file(dist, "fonts/font.woff2", "font");
  const image = file(publicDir, "images/bikes/b1/old.jpg", "old image");
  file(publicDir, "images/bikes/b1/1234567890-abcdefgh.jpg", "photo");
  file(publicDir, "images/bikes/manifest.json", "{}");

  const app = express();
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });
  app.use("/dashboard", express.static(dist, staticCacheOptions(dist, { versionedAssets: true })));
  app.use("/dashboard", express.static(publicDir, staticCacheOptions(publicDir)));
  app.get("/api/analytics/auto", (req, res) => res.json({ activities: [] }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}`;

  for (const asset of ["main-1234abcd.js", "main-1234abcd.css"]) {
    const response = await fetch(`${url}/dashboard/assets/${asset}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, max-age=31536000, immutable");
    assert.equal(response.headers.get("pragma"), null);
    assert.equal(response.headers.get("expires"), null);
  }
  const photo = await fetch(`${url}/dashboard/images/bikes/b1/1234567890-abcdefgh.jpg`);
  assert.equal(photo.headers.get("cache-control"), "private, max-age=2592000, immutable");
  const font = await fetch(`${url}/dashboard/fonts/font.woff2`);
  assert.equal(font.headers.get("cache-control"), "private, max-age=0, must-revalidate");

  const first = await fetch(`${url}/dashboard/images/bikes/b1/old.jpg`);
  assert.equal(first.headers.get("cache-control"), "private, max-age=0, must-revalidate");
  const etag = first.headers.get("etag");
  assert.ok(etag);
  const unchanged = await fetch(`${url}/dashboard/images/bikes/b1/old.jpg`, {
    headers: { "If-None-Match": etag, "Cache-Control": "max-age=0" }
  });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get("cache-control"), "private, max-age=0, must-revalidate");
  fs.writeFileSync(image, "changed image with a different size");
  const changed = await fetch(`${url}/dashboard/images/bikes/b1/old.jpg`, {
    headers: { "If-None-Match": etag, "Cache-Control": "max-age=0" }
  });
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), "changed image with a different size");

  for (const route of ["/dashboard/index.html", "/dashboard/images/bikes/manifest.json", "/api/analytics/auto", "/dashboard/missing.jpg"]) {
    const response = await fetch(`${url}${route}`);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(response.headers.get("pragma"), "no-cache");
  }
});
