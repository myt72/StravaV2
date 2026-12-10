/**
 * Adds Strava-style climb categories (4, 3, 2, 1, HC) to every effort in cache.json.
 * Usage: node scripts/backfillClimbCategories.js [--dry-run] [--no-backup]
 */
const fs = require("fs");
const path = require("path");
const { backfillCache } = require("../lib/climbCategory");

const CACHE_FILE = path.resolve(__dirname, "..", "cache.json");
const dryRun = process.argv.includes("--dry-run");
const backup = !process.argv.includes("--no-backup");

if (!fs.existsSync(CACHE_FILE)) {
  console.error(`cache.json not found at: ${CACHE_FILE}`);
  process.exit(1);
}

const cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
const stats = backfillCache(cache);
console.log(`Efforts: ${stats.efforts}, updated: ${stats.updated}, categorized: ${stats.categorized}`);

if (dryRun) {
  console.log("Dry run: cache.json not modified.");
} else if (!stats.updated) {
  console.log("Already up to date.");
} else {
  if (backup) {
    const file = path.resolve(path.dirname(CACHE_FILE), `cache.backup.${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.copyFileSync(CACHE_FILE, file);
    console.log(`Backup created: ${file}`);
  }
  const tmp = `${CACHE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, CACHE_FILE);
  console.log("cache.json updated.");
}
