const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGarminWellness, normalize, validDate } = require("../lib/garminWellness");

const response = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
  json: async () => body
});

async function finished(service) {
  for (let i = 0; i < 100; i++) {
    const status = service.status();
    if (!status.running) return status;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error("Garmin fetch did not finish");
}

test("Garmin summaries preserve missing metrics, zeros and only requested data", () => {
  const rows = normalize({ data: [{
    calendarDate: "2024-01-01",
    movement: { steps: { value: 0 }, floorsAscended: { value: 2.5 } },
    intensityMinutes: { moderate: 10, vigorous: 3 },
    heartRate: { restingValue: 50 }
  }, { calendarDate: "2024-01-02" }] }, "2024-01-01", "2024-01-31");
  assert.deepEqual(rows, [
    { date: "2024-01-01", steps: 0, floors: 2.5, moderate: 10, vigorous: 3 },
    { date: "2024-01-02", steps: null, floors: null, moderate: null, vigorous: null }
  ]);
  assert.equal(validDate("2024-02-30"), false);
  assert.throws(() => normalize({ data: [ { calendarDate: "2024-01-01" }, { calendarDate: "2024-01-01" } ] }, "2024-01-01", "2024-01-31"), /duplicate/);
  assert.throws(() => normalize({}, "2024-01-01", "2024-01-31"), /unexpected/);
});

test("fetch persists successful chunks, resumes after Garmin failure and refreshes on later fetches", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "garmin-wellness-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "wellness.json");
  let fail = true;
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: String(url), authorization: options.headers.Authorization });
    if (String(url).includes("personalapitoken")) return response("test-token");
    const query = new URL(url).searchParams;
    const start = query.get("startDate");
    if (start === "2024-02-01" && fail) {
      fail = false;
      return response("", 429);
    }
    return response({ data: [{ calendarDate: start, movement: { steps: { value: 123 } } }] });
  };
  let service = createGarminWellness({ file, apiKey: "test-key", fetch, today: () => "2024-02-03" });
  assert.throws(() => service.start("2024-02-30"), /valid start date/);
  service.start("2024-01-01");
  assert.throws(() => service.start("2024-01-01"), /already running/);
  let result = await finished(service);
  assert.match(result.message, /429/);
  assert.equal(result.sync.nextDate, "2024-02-01");
  assert.deepEqual(result.days.map(d => d.date), ["2024-01-01"]);
  service = createGarminWellness({ file, apiKey: "test-key", fetch, today: () => "2024-02-03" });
  service.start("2024-01-01");
  result = await finished(service);
  assert.equal(result.sync.nextDate, "2024-02-04");
  assert.deepEqual(result.days.map(d => d.date), ["2024-01-01", "2024-02-01"]);
  assert.equal(calls.filter(c => c.url.includes("startDate=2024-01-01")).length, 1);
  assert.equal(calls[0].authorization, "ApiKey test-key");
  assert.equal(calls[1].authorization, "Bearer test-token");
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /test-key|test-token/);
  service.start("2024-01-01");
  await finished(service);
  assert.equal(calls.filter(c => c.url.includes("startDate=2024-01-01")).length, 2);
});

test("Garmin configuration and authentication errors are explicit and leave no credentials in the cache", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "garmin-auth-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "wellness.json");
  const fetch = async () => response("private response", 401);
  const missing = createGarminWellness({ file, apiKey: "", fetch, today: () => "2024-01-01" });
  assert.throws(() => missing.start("2024-01-01"), /Configure/);
  const service = createGarminWellness({ file, apiKey: "secret", fetch, today: () => "2024-01-01" });
  service.start("2024-01-01");
  const status = await finished(service);
  assert.match(status.message, /HTTP 401/);
  assert.doesNotMatch(status.message, /secret|private response/);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /secret|private response/);
  assert.equal(status.sync.nextDate, "2024-01-01");
});

test("wellness aggregation groups calendar weeks across years and tracks missing values", async () => {
  const { aggregateGarminWellness } = await import("../client/src/lib/garminWellness.js");
  const days = [
    { date: "2024-12-30", steps: 100, floors: null, moderate: 10, vigorous: 5 },
    { date: "2025-01-01", steps: 0, floors: 2, moderate: null, vigorous: 1 }
  ];
  assert.deepEqual(aggregateGarminWellness(days, "week"), [{
    key: "2024-12-30", days: 2, steps: 100, floors: 2, intensity: 20,
    counts: { steps: 2, floors: 1, intensity: 1 },
    avg: { steps: 50, floors: 2, intensity: 20 }
  }]);
  assert.deepEqual(aggregateGarminWellness(days, "year").map(r => r.key), ["2025", "2024"]);
  assert.deepEqual(aggregateGarminWellness(days, "month").map(r => r.key), ["2025-01", "2024-12"]);
});

test("Garmin period labels display month first without changing sort keys", async () => {
  const { formatGarminPeriod } = await import("../client/src/lib/garminWellness.js");
  assert.equal(formatGarminPeriod("2024-12-30"), "12/30/2024");
  assert.equal(formatGarminPeriod("2024-12"), "12/2024");
  assert.equal(formatGarminPeriod("2024"), "2024");
});

test("rolling 12-month Garmin totals start after a full year and ignore pre-2024 data", async () => {
  const { buildGarminRolling, aggregateGarminWellness } = await import("../client/src/lib/garminWellness.js");
  const days = [{ date: "2023-12-31", steps: 999, floors: 9, moderate: 1, vigorous: 1 }];
  for (let m = 1; m <= 13; m++) {
    const date = m <= 12 ? `2024-${String(m).padStart(2, "0")}-01` : "2025-01-01";
    days.push({ date, steps: 100, floors: 1, moderate: 10, vigorous: 5 });
  }
  const rolling = buildGarminRolling(days);
  assert.deepEqual(rolling.map(r => r.label), ["01/2025", "12/2024"]);
  assert.equal(rolling[0].steps, 1200);
  assert.equal(rolling[1].steps, 1200);
  assert.equal(rolling[1].intensity, 240);
  assert.deepEqual(aggregateGarminWellness(days, "year").map(r => r.key), ["2025", "2024"]);
});

test("Garmin summary reports averages, bests, goal streaks and best periods", async () => {
  const { summarizeGarminWellness, aggregateGarminWellness, bestPeriods, buildWeekdayAverages } = await import("../client/src/lib/garminWellness.js");
  const days = [
    { date: "2024-01-01", steps: 12000, floors: 5, moderate: 20, vigorous: 10 },
    { date: "2024-01-02", steps: 11000, floors: 3, moderate: 0, vigorous: 0 },
    { date: "2024-01-03", steps: 4000, floors: 1, moderate: 0, vigorous: 0 },
    { date: "2024-01-04", steps: 15000, floors: 9, moderate: 0, vigorous: 0 }
  ];
  const s = summarizeGarminWellness(days);
  assert.equal(s.avg.steps, 10500);
  assert.deepEqual(s.bestDay.steps, { date: "2024-01-04", value: 15000 });
  assert.deepEqual(s.stepGoal.longest, { length: 2, end: "2024-01-02" });
  assert.equal(s.stepGoal.current, 1);
  assert.equal(s.stepGoal.days, 3);
  assert.deepEqual(bestPeriods(aggregateGarminWellness(days, "day")).steps, "2024-01-04");
  assert.equal(buildWeekdayAverages(days)[0].steps, 12000);
  assert.equal(summarizeGarminWellness([{ date: "2023-05-01", steps: 1 }]), null);
});

test("Garmin period summaries use calendar bounds and count only available values", async () => {
  const { garminDaysInPeriod, garminPeriodTotals } = await import("../client/src/lib/garminWellness.js");
  const days = [
    { date: "2023-12-31", steps: 100 },
    { date: "2024-01-01", steps: 0, floors: null, moderate: 10, vigorous: 5 },
    { date: "2024-01-02", steps: null, floors: 2, moderate: null, vigorous: 1 },
    { date: "2024-02-01", steps: 100 }
  ];
  const selected = garminDaysInPeriod(days, new Date(2024, 0, 1), new Date(2024, 1, 1));
  assert.equal(selected.length, 2);
  const totals = garminPeriodTotals(selected);
  assert.deepEqual(totals, { days: 2, steps: 0, floors: 2, intensity: 20, counts: { steps: 1, floors: 1, intensity: 1 } });
  assert.equal(garminPeriodTotals([]).steps, null);
});

test("Garmin activity-day comparison deduplicates activities and excludes missing steps", async () => {
  const { garminActivityDayComparison } = await import("../client/src/lib/garminWellness.js");
  const days = [{ date: "2024-01-01", steps: 100 }, { date: "2024-01-02", steps: 300 }, { date: "2024-01-03", steps: null }, { date: "2023-12-31", steps: 999 }];
  const activities = [{ start_date: "2024-01-01T12:00:00" }, { start_date: "2024-01-01T14:00:00" }, { start_date: "bad" }];
  const result = garminActivityDayComparison(days, activities);
  assert.deepEqual(result.map(row => [row.count, row.average]), [[1, 100], [1, 300]]);
});

test("monthly Garmin and Strava comparison keeps missing wellness distinct from zero", async () => {
  const { garminMonthlyComparison } = await import("../client/src/lib/garminWellness.js");
  const days = [{ date: "2024-01-01", steps: 0, floors: 2, moderate: 10, vigorous: 5 }, { date: "2024-03-01", steps: 5 }];
  const activities = [{ start_date: "2024-02-01T12:00:00", distance: 1000 }, { start_date: "2024-02-02T12:00:00", distance: 2000 }];
  const result = garminMonthlyComparison(days, activities);
  assert.deepEqual(result.map(row => row.key), ["2024-03", "2024-02", "2024-01"]);
  assert.equal(result[1].steps, null);
  assert.equal(result[1].activityCount, 2);
  assert.equal(result[1].distance, 3000);
  assert.equal(result[2].steps, 0);
  assert.equal(result[2].intensity, 20);
});
