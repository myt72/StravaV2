const fs = require("fs");
const express = require("express");

const SECTIONS = ["details", "components", "geometry"];
const SAFE_ID = /^[a-z][a-z0-9_]{0,63}$/;
const GEAR_ID = /^[A-Za-z0-9_-]{1,100}$/;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const object = value => value && typeof value === "object" && !Array.isArray(value);

function readDefinitions(file) {
  const definitions = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!object(definitions)) throw new Error("Bike attribute definitions must be an object");
  for (const section of SECTIONS) {
    const fields = definitions[section];
    if (!Array.isArray(fields) || fields.length > 100) throw new Error(`Invalid bike attribute section: ${section}`);
    const ids = new Set();
    for (const field of fields) {
      if (!object(field) || typeof field.id !== "string" || !SAFE_ID.test(field.id) ||
          forbidden.has(field.id) || ids.has(field.id) || typeof field.label !== "string" ||
          !field.label.trim() || field.label.length > 100) {
        throw new Error(`Invalid or duplicate field in bike attribute section: ${section}`);
      }
      ids.add(field.id);
    }
  }
  return Object.fromEntries(SECTIONS.map(section => [section, definitions[section]]));
}

function createBikeAttributesRouter({ definitionsFile, loadSettings, saveSettings }) {
  const router = express.Router();
  router.param("gearId", (req, res, next, gearId) => {
    if (!GEAR_ID.test(gearId) || forbidden.has(gearId)) {
      return res.status(400).json({ error: "Invalid gear id" });
    }
    next();
  });
  router.get("/:gearId", (req, res) => {
    try {
      const definitions = readDefinitions(definitionsFile);
      const settings = loadSettings();
      const all = object(settings.bikeAttributes) ? settings.bikeAttributes : {};
      const values = Object.hasOwn(all, req.params.gearId) && object(all[req.params.gearId]) ? all[req.params.gearId] : {};
      res.json({ definitions, values });
    } catch (err) {
      console.error("Failed to load bike attributes:", err);
      res.status(500).json({ error: "Failed to load bike attributes or definitions" });
    }
  });
  router.put("/:gearId/:section", (req, res) => {
    try {
      const definitions = readDefinitions(definitionsFile);
      const section = req.params.section;
      if (!SECTIONS.includes(section)) return res.status(400).json({ error: "Invalid section" });
      const values = req.body;
      const allowed = new Set(definitions[section].map(field => field.id));
      if (!object(values) || Object.entries(values).some(([key, value]) =>
        !allowed.has(key) || typeof value !== "string" || value.length > 500)) {
        return res.status(400).json({ error: "Values must be defined fields containing text of at most 500 characters" });
      }
      const settings = loadSettings();
      const all = object(settings.bikeAttributes) ? settings.bikeAttributes : {};
      const bike = Object.hasOwn(all, req.params.gearId) && object(all[req.params.gearId]) ? all[req.params.gearId] : {};
      const previous = object(bike[section]) ? bike[section] : {};
      bike[section] = { ...previous, ...values };
      all[req.params.gearId] = bike;
      settings.bikeAttributes = all;
      saveSettings(settings);
      res.json({ values: bike[section] });
    } catch (err) {
      console.error("Failed to save bike attributes:", err);
      res.status(500).json({ error: "Failed to save bike attributes" });
    }
  });
  return router;
}

module.exports = { createBikeAttributesRouter, readDefinitions };
