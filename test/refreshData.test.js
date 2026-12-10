const test = require("node:test");
const assert = require("node:assert/strict");

test("refreshes Strava first, then Garmin from the last saved date and waits for completion", async () => {
  const { refreshData } = await import("../client/src/lib/refreshData.js");
  const calls = [];
  const progress = [];
  const statuses = [
    { configured: true, running: false, lastDate: "2026-12-09" },
    { configured: true, running: false, sync: { nextDate: "2026-12-11", endDate: "2026-12-10" }, message: "Garmin wellness fetch complete." }
  ];
  const result = await refreshData(async kind => {
    calls.push(kind);
    return { type: "success", text: "Strava complete." };
  }, message => progress.push(message), {
    getGarmin: async () => { calls.push("status"); return statuses.shift(); },
    startGarmin: async date => { calls.push(date); return { running: true, message: "Fetching 2026-12-09 through 2026-12-10." }; },
    wait: async () => { calls.push("wait"); }
  });
  assert.deepEqual(calls, ["refresh", "status", "2026-12-09", "wait", "status"]);
  assert.equal(result.type, "success");
  assert.match(result.text, /Strava complete/);
  assert.match(result.text, /12\/09\/2026/);
  assert.match(progress.at(-1).text, /12\/10\/2026/);
});

test("reports incomplete Garmin runs and preserves Strava failures", async () => {
  const { refreshData } = await import("../client/src/lib/refreshData.js");
  const progress = [];
  const result = await refreshData(async () => ({ type: "error", text: "Strava failed." }), item => progress.push(item), {
    getGarmin: async () => ({ configured: true, lastDate: "2026-12-09" }),
    startGarmin: async () => ({ running: false, sync: { nextDate: "2026-12-09", endDate: "2026-12-10" }, message: "Garmin rate limit reached." })
  });
  assert.equal(result.type, "error");
  assert.match(result.text, /Strava failed/);
  assert.match(result.text, /rate limit/);
  const garminSuccess = await refreshData(async () => { throw new Error("Strava unavailable"); }, () => {}, {
    getGarmin: async () => ({ configured: true, lastDate: "2026-12-09" }),
    startGarmin: async () => ({ running: false, sync: { nextDate: "2026-12-11", endDate: "2026-12-10" } })
  });
  assert.equal(garminSuccess.type, "error");
  assert.match(garminSuccess.text, /Strava unavailable/);
  assert.match(garminSuccess.text, /complete/);
});

test("reports Garmin prerequisites, existing jobs and API failures without starting another fetch", async () => {
  const { refreshData } = await import("../client/src/lib/refreshData.js");
  for (const [status, message] of [
    [{ configured: false }, /not configured/],
    [{ configured: true, running: true, lastDate: "2026-12-09" }, /already running/],
    [{ configured: true, running: false, lastDate: null }, /initial fetch/]
  ]) {
    const result = await refreshData(async () => ({ type: "success", text: "Done." }), () => {}, {
      getGarmin: async () => status,
      startGarmin: async () => { assert.fail("must not start"); }
    });
    assert.equal(result.type, "error");
    assert.match(result.text, message);
  }
  const failed = await refreshData(async () => ({ type: "success", text: "Done." }), () => {}, {
    getGarmin: async () => { throw new Error("Wrong password"); }
  });
  assert.match(failed.text, /Wrong password/);
  assert.equal(failed.type, "error");
});
