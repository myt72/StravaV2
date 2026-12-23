const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createYearEndArtRouter } = require("../lib/yearEndArt");

test("art folder changes are reflected without rebuilding or restarting", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "year-end-art-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "art");
  const app = express();
  app.use("/api/year-end-art", createYearEndArtRouter(directory));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const list = async () => (await (await fetch(`${base}/api/year-end-art`)).json()).images;

  assert.deepEqual(await list(), []);
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, "my ride.JPG"), "first image");
  await fs.writeFile(path.join(directory, "notes.txt"), "not an image");
  await fs.writeFile(path.join(directory, ".hidden.jpg"), "hidden");
  if (process.platform !== "win32") await fs.symlink(path.join(directory, "notes.txt"), path.join(directory, "link.jpg"));
  assert.deepEqual(await list(), ["/api/year-end-art/my%20ride.JPG"]);
  let response = await fetch(`${base}/api/year-end-art/my%20ride.JPG`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "first image");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  if (process.platform !== "win32") assert.equal((await fetch(`${base}/api/year-end-art/link.jpg`)).status, 404);
  assert.equal((await fetch(`${base}/api/year-end-art/notes.txt`)).status, 404);
  assert.equal((await fetch(`${base}/api/year-end-art/%2e%2e%2fnotes.txt`)).status, 404);

  await fs.writeFile(path.join(directory, "my ride.JPG"), "replacement image");
  response = await fetch(`${base}/api/year-end-art/my%20ride.JPG`);
  assert.equal(await response.text(), "replacement image");
  await fs.unlink(path.join(directory, "my ride.JPG"));
  assert.deepEqual(await list(), []);
});
