const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createBikeAttributesRouter } = require("../lib/bikeAttributes");

test("bike attributes persist per bike and section and reload definitions at runtime", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bike-attributes-"));
  const definitionsFile = path.join(dir, "definitions.json");
  const settingsFile = path.join(dir, "settings.json");
  const definitions = JSON.parse(fs.readFileSync(path.join(__dirname, "../bike-attributes.json"), "utf8"));
  const writeDefinitions = () => fs.writeFileSync(definitionsFile, JSON.stringify(definitions));
  writeDefinitions();
  fs.writeFileSync(settingsFile, JSON.stringify({ hiddenThemes: ["dark"] }));
  const app = express();
  app.use(express.json());
  app.use("/api/bike-attributes", createBikeAttributesRouter({
    definitionsFile,
    loadSettings: () => JSON.parse(fs.readFileSync(settingsFile, "utf8")),
    saveSettings: value => fs.writeFileSync(settingsFile, JSON.stringify(value))
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}/api/bike-attributes`;
  const get = async gid => (await fetch(`${base}/${gid}`)).json();
  const put = (gid, section, data) => fetch(`${base}/${gid}/${section}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
  });

  assert.equal((await put("b1", "details", { brand: "Example", weight: "9 kg" })).status, 200);
  assert.equal((await put("b1", "components", { fork: "Carbon" })).status, 200);
  assert.equal((await put("b2", "details", { brand: "Other" })).status, 200);
  assert.equal((await put("b1", "details", { brand: "Updated" })).status, 200);
  assert.deepEqual((await get("b1")).values, { details: { brand: "Updated", weight: "9 kg" }, components: { fork: "Carbon" } });
  assert.equal((await get("b2")).values.details.brand, "Other");
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile)).hiddenThemes, ["dark"]);

  assert.equal((await put("b1", "components", { crankset: "New" })).status, 400);
  definitions.components.push({ id: "crankset", label: "Crankset" });
  writeDefinitions();
  assert.equal((await get("b1")).definitions.components.at(-1).label, "Crankset");
  assert.equal((await put("b1", "components", { crankset: "New" })).status, 200);
  definitions.components = definitions.components.filter(field => field.id !== "fork");
  writeDefinitions();
  await put("b1", "components", { crankset: "Changed" });
  assert.equal((await get("b1")).values.components.fork, "Carbon");
  assert.equal((await put("b1", "details", { brand: 10 })).status, 400);
  assert.equal((await put("b1", "details", { brand: "x".repeat(501) })).status, 400);
  assert.equal((await put("constructor", "details", { brand: "x" })).status, 400);
  assert.equal((await put("b1", "other", {})).status, 400);
  definitions.details.push({ id: "brand", label: "Duplicate" });
  writeDefinitions();
  assert.equal((await fetch(`${base}/b1`)).status, 500);
});
