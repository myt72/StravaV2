const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");

const IMAGE_NAME = /^[^.].*\.(svg|png|jpe?g|webp|avif)$/i;

function createYearEndArtRouter(directory) {
  const router = express.Router();
  router.get("/", async (req, res) => {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      const images = entries.filter(entry => entry.isFile() && IMAGE_NAME.test(entry.name))
        .map(entry => entry.name).sort()
        .map(name => `/api/year-end-art/${encodeURIComponent(name)}`);
      res.json({ images });
    } catch (err) {
      if (err.code === "ENOENT") return res.json({ images: [] });
      console.error("Could not read Year in Review art:", err);
      res.status(500).json({ error: "Could not read Year in Review art folder." });
    }
  });
  router.get("/:filename", async (req, res) => {
    const name = req.params.filename;
    if (!IMAGE_NAME.test(name) || path.basename(name) !== name || name.includes("\\"))
      return res.status(404).end();
    const file = path.join(directory, name);
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile()) return res.status(404).end();
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.sendFile(file);
    } catch (err) {
      if (err.code === "ENOENT") return res.status(404).end();
      console.error("Could not read Year in Review image:", err);
      res.status(500).json({ error: "Could not read Year in Review image." });
    }
  });
  return router;
}

module.exports = { createYearEndArtRouter };
