#!/usr/bin/env node
/*
 * Compare segment effort counts between an older cache backup and the current cache.json.
 *
 * Usage: node scripts/compareCacheSegments.js <old-backup.json> [current=cache.json] [--top=15] [--all] [--json]
 *
 * Read-only. Reports totals, new efforts per segment/activity/year, and suspicious duplicates
 * (same segment on the same activity with the same elapsed_time but a different start_date format/value),
 * which would indicate the "Missing efforts added" backfill is re-adding efforts it already had.
 */
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith("--")).map(a => {
  const [k, v] = a.slice(2).split("=");
  return [k, v === undefined ? true : v];
}));
const files = args.filter(a => !a.startsWith("--"));
if (!files.length) {
  console.error("Usage: node scripts/compareCacheSegments.js <old-backup.json> [current=cache.json] [--top=15] [--all] [--json]");
  process.exit(1);
}
const oldFile = path.resolve(files[0]);
const newFile = path.resolve(files[1] || path.join(__dirname, "..", "cache.json"));
const top = Number(flags.top) || 15;

const load = f => JSON.parse(fs.readFileSync(f, "utf8"));
const oldCache = load(oldFile);
const newCache = load(newFile);

const effortKey = e => `${e.segment_id}|${e.start_date}`;
const rideIds = c => new Set((c.activities || []).filter(a => a && a.sport_type === "Ride").map(a => String(a.id)));
const actById = c => new Map((c.activities || []).map(a => [String(a.id), a]));
const names = new Map();

function count(c) {
  const sd = c.segmentData || {};
  let efforts = 0;
  const perSegment = new Map();
  for (const list of Object.values(sd)) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || !e.segment_id) continue;
      efforts++;
      const id = String(e.segment_id);
      perSegment.set(id, (perSegment.get(id) || 0) + 1);
      if (e.segment_name) names.set(id, e.segment_name);
    }
  }
  return { activities: Object.keys(sd).length, efforts, perSegment };
}

const o = count(oldCache);
const n = count(newCache);

const oldSd = oldCache.segmentData || {};
const newSd = newCache.segmentData || {};
const newActs = actById(newCache);

const addedByActivity = [];
const addedByYear = {};
const removed = [];
let addedTotal = 0;
let addedToExistingActivities = 0;
let newActivitiesWithData = 0;

for (const [aid, list] of Object.entries(newSd)) {
  if (!Array.isArray(list)) continue;
  const before = oldSd[aid];
  const beforeKeys = new Set(Array.isArray(before) ? before.map(effortKey) : []);
  const added = list.filter(e => e && e.segment_id && !beforeKeys.has(effortKey(e)));
  if (!added.length) continue;
  addedTotal += added.length;
  if (Array.isArray(before)) addedToExistingActivities += added.length; else newActivitiesWithData++;
  addedByActivity.push({ id: aid, added: added.length, before: Array.isArray(before) ? before.length : null, after: list.length, name: newActs.get(aid)?.name });
  const year = (newActs.get(aid)?.start_date || added[0].start_date || "unknown").slice(0, 4);
  addedByYear[year] = (addedByYear[year] || 0) + added.length;
}
for (const [aid, list] of Object.entries(oldSd)) {
  if (!Array.isArray(list)) continue;
  const afterKeys = new Set(Array.isArray(newSd[aid]) ? newSd[aid].map(effortKey) : []);
  const gone = list.filter(e => e && e.segment_id && !afterKeys.has(effortKey(e))).length;
  if (gone) removed.push({ id: aid, gone });
}

// Duplicate detection in the current cache
const dupes = [];
for (const [aid, list] of Object.entries(newSd)) {
  if (!Array.isArray(list)) continue;
  const seen = new Map();
  for (const e of list) {
    if (!e || !e.segment_id) continue;
    const k = `${e.segment_id}|${e.elapsed_time}`;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  for (const [k, c] of seen) if (c > 1) dupes.push({ activity: aid, segment: k.split("|")[0], elapsed: k.split("|")[1], copies: c });
}

const segDiffs = [...n.perSegment.entries()]
  .map(([id, after]) => ({ id, name: names.get(id) || `Segment ${id}`, before: o.perSegment.get(id) || 0, after }))
  .map(s => ({ ...s, diff: s.after - s.before }))
  .filter(s => s.diff !== 0)
  .sort((a, b) => b.diff - a.diff);
const newSegments = segDiffs.filter(s => s.before === 0).sort((a, b) => b.after - a.after);
const segmentsGone = [...o.perSegment.keys()].filter(id => !n.perSegment.has(id)).length;
const segmentsNew = [...n.perSegment.keys()].filter(id => !o.perSegment.has(id)).length;

const syncStatus = c => {
  const out = {};
  Object.values(c.segmentEffortSync || {}).forEach(v => {
    const k = v?.status || (v?.checkedAt ? "checked" : "unknown");
    out[k] = (out[k] || 0) + 1;
  });
  return out;
};

const result = {
  files: { old: oldFile, current: newFile },
  totals: {
    oldEfforts: o.efforts, newEfforts: n.efforts, diff: n.efforts - o.efforts,
    oldActivitiesWithSegmentData: o.activities, newActivitiesWithSegmentData: n.activities,
    oldUniqueSegments: o.perSegment.size, newUniqueSegments: n.perSegment.size, segmentsNew, segmentsGone
  },
  added: { total: addedTotal, toActivitiesAlreadyInBackup: addedToExistingActivities, inActivitiesNewSinceBackup: newActivitiesWithData, activitiesTouched: addedByActivity.length, byYear: addedByYear },
  removedFromBackup: { efforts: removed.reduce((s, r) => s + r.gone, 0), activities: removed.length },
  efforts: { oldRideActivities: rideIds(oldCache).size, newRideActivities: rideIds(newCache).size },
  metaTotalAdded: { old: oldCache.segmentEffortMeta?.totalAdded ?? null, current: newCache.segmentEffortMeta?.totalAdded ?? null },
  segmentEffortSync: { old: syncStatus(oldCache), current: syncStatus(newCache), oldCount: Object.keys(oldCache.segmentEffortSync || {}).length, currentCount: Object.keys(newCache.segmentEffortSync || {}).length },
  suspectedDuplicates: { count: dupes.length, sample: dupes.slice(0, top) },
  newSegments,
  topSegmentsGained: segDiffs.slice(0, top),
  topSegmentsLost: segDiffs.filter(s => s.diff < 0).slice(-top).reverse(),
  topActivitiesGained: addedByActivity.sort((a, b) => b.added - a.added).slice(0, top)
};

if (flags.json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const f = x => Number(x).toLocaleString();
console.log(`Old:     ${oldFile}\nCurrent: ${newFile}\n`);
console.log("== Totals ==");
console.log(`Segment efforts:        ${f(o.efforts)} -> ${f(n.efforts)}  (${n.efforts - o.efforts >= 0 ? "+" : ""}${f(n.efforts - o.efforts)})`);
console.log(`Activities w/ efforts:  ${f(o.activities)} -> ${f(n.activities)}`);
console.log(`Unique segments:        ${f(o.perSegment.size)} -> ${f(n.perSegment.size)}  (+${segmentsNew} new, -${segmentsGone} gone)`);
console.log(`Backfill meta totalAdded: ${result.metaTotalAdded.old} -> ${result.metaTotalAdded.current}`);
console.log(`segmentEffortSync entries: ${result.segmentEffortSync.oldCount} -> ${result.segmentEffortSync.currentCount}  ${JSON.stringify(result.segmentEffortSync.current)}`);
console.log("\n== Efforts new vs backup ==");
console.log(`Total new efforts: ${f(addedTotal)} across ${f(addedByActivity.length)} activities`);
console.log(`  on activities already in backup: ${f(addedToExistingActivities)}`);
console.log(`  on activities new since backup:  ${f(addedTotal - addedToExistingActivities)}`);
console.log(`By year: ${Object.entries(addedByYear).sort().map(([y, c]) => `${y}:${f(c)}`).join("  ")}`);
console.log(`Efforts in backup missing now: ${f(result.removedFromBackup.efforts)} (${result.removedFromBackup.activities} activities)`);
console.log(`\n== Suspected duplicates (same activity+segment+elapsed_time) ==\n${f(dupes.length)} groups`);
dupes.slice(0, top).forEach(d => console.log(`  activity ${d.activity} segment ${d.segment} elapsed ${d.elapsed} x${d.copies}`));
console.log(`\n== Segments in current but NOT in backup (${f(newSegments.length)}) ==`);
(flags.all ? newSegments : newSegments.slice(0, top)).forEach(s => console.log(`  ${String(s.after).padStart(5)} efforts  ${s.name} (${s.id})`));
if (!flags.all && newSegments.length > top) console.log(`  ... ${f(newSegments.length - top)} more (use --all)`);
console.log(`\n== Top ${top} segments gained ==`);
result.topSegmentsGained.forEach(s => console.log(`  +${String(s.diff).padEnd(6)} ${s.before} -> ${s.after}  ${s.name} (${s.id})`));
if (result.topSegmentsLost.length) {
  console.log(`\n== Segments that lost efforts ==`);
  result.topSegmentsLost.forEach(s => console.log(`  ${String(s.diff).padEnd(7)} ${s.before} -> ${s.after}  ${s.name} (${s.id})`));
}
console.log(`\n== Top ${top} activities gained ==`);
result.topActivitiesGained.forEach(a => console.log(`  +${String(a.added).padEnd(4)} ${a.before ?? "new"} -> ${a.after}  ${a.id} ${a.name || ""}`));
