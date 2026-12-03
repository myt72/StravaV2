#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const [backupFile, currentFile = path.join(__dirname, "..", "cache.json"), activityId = "1572521", ...extra] = process.argv.slice(2);
if (!backupFile || extra.length || !/^\d+$/.test(activityId)) {
  console.error("Usage: node scripts/compareActivitySegments.js <backup.json> [current.json] [activity-id]");
  process.exit(1);
}

function readEfforts(file, label) {
  let cache;
  try {
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Could not read ${label} cache ${file}: ${error.message}`);
  }
  const data = cache && cache.segmentData;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${label} cache has no valid segmentData.`);
  }
  if (!Object.hasOwn(data, activityId)) {
    throw new Error(`Activity ${activityId} has no segmentData entry in the ${label} cache; it may not have been fetched.`);
  }
  const efforts = data[activityId];
  if (!Array.isArray(efforts) || efforts.some(e => !e || e.segment_id == null || e.segment_id === "")) {
    throw new Error(`Activity ${activityId} has invalid segment efforts in the ${label} cache.`);
  }
  return efforts;
}

try {
  const oldEfforts = readEfforts(backupFile, "backup");
  const currentEfforts = readEfforts(currentFile, "current");
  const oldIds = new Set(oldEfforts.map(e => String(e.segment_id)));
  const newSegments = new Map();
  for (const effort of currentEfforts) {
    const id = String(effort.segment_id);
    if (oldIds.has(id)) continue;
    if (!newSegments.has(id)) newSegments.set(id, []);
    newSegments.get(id).push(effort);
  }

  console.log(`Activity: ${activityId}`);
  console.log(`Backup: ${backupFile}`);
  console.log(`Current: ${currentFile}`);
  console.log(`Efforts: ${oldEfforts.length} in backup, ${currentEfforts.length} in current`);
  console.log(`Segments present in current but not backup: ${newSegments.size}`);
  for (const [id, efforts] of newSegments) {
    console.log(`\n${efforts[0].segment_name || "(unnamed)"} (segment ${id}; ${efforts.length} effort${efforts.length === 1 ? "" : "s"})`);
    for (const effort of efforts) {
      console.log(`  start: ${effort.start_date ?? "unknown"}; elapsed seconds: ${effort.elapsed_time ?? "unknown"}`);
    }
  }
  console.log("\nCompared by segment ID within this activity; additional efforts on an existing segment are not listed.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
