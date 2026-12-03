const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const script = path.join(__dirname, "..", "scripts", "compareActivitySegments.js");

function run(t, oldData, currentData, id) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "compare-activity-segments-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const backup = path.join(dir, "backup.json");
  const current = path.join(dir, "current.json");
  fs.writeFileSync(backup, JSON.stringify(oldData));
  fs.writeFileSync(current, JSON.stringify(currentData));
  return spawnSync(process.execPath, [script, backup, current, ...(id ? [id] : [])], { encoding: "utf8" });
}

test("lists all new segment IDs only for the selected activity", t => {
  const oldData = { segmentData: { 1572521: [{ segment_id: 1 }], 2: [{ segment_id: 3 }] } };
  const currentData = { segmentData: {
    1572521: [
      { segment_id: "1", segment_name: "Existing", start_date: "new date" },
      { segment_id: 3, segment_name: "New", start_date: "2020-01-01", elapsed_time: 42 },
      { segment_id: 3, segment_name: "New", start_date: "2020-01-02", elapsed_time: 43 }
    ],
    2: [{ segment_id: 4, segment_name: "Other activity" }]
  } };
  const result = run(t, oldData, currentData);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Segments present in current but not backup: 1/);
  assert.match(result.stdout, /New \(segment 3; 2 efforts\)/);
  assert.match(result.stdout, /2020-01-02/);
  assert.doesNotMatch(result.stdout, /Existing|Other activity/);
});

test("supports a different activity and an empty difference", t => {
  const cache = { segmentData: { 99: [{ segment_id: 10 }] } };
  const result = run(t, cache, cache, "99");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Activity: 99/);
  assert.match(result.stdout, /not backup: 0/);
});

test("reports missing or malformed activity data rather than treating it as empty", t => {
  const missing = run(t, { segmentData: {} }, { segmentData: { 1572521: [] } });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /no segmentData entry in the backup/);
  const invalid = run(t, { segmentData: { 1572521: [] } }, { segmentData: { 1572521: [null] } });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /invalid segment efforts in the current/);
});
