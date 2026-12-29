const test = require("node:test");
const assert = require("node:assert/strict");
const { createAxsSync, matchActivity, parseFit, selectPending } = require("../lib/axs");

const at = seconds => new Date(Date.UTC(2025, 0, 1, 12, 0, seconds));

async function fitFile(events) {
  const { Encoder, Profile } = await import("@garmin/fitsdk");
  const encoder = new Encoder();
  encoder.onMesg(Profile.MesgNum.FILE_ID, { type: "activity", manufacturer: "garmin", timeCreated: at(0) });
  for (const event of events) encoder.onMesg(Profile.MesgNum.EVENT, event);
  return Buffer.from(encoder.close());
}

const timer = (seconds, eventType) => ({ timestamp: at(seconds), event: "timer", eventType });
const shift = (seconds, rearGearNum, rearGear) => ({
  timestamp: at(seconds), event: "rearGearChange", eventType: "marker", frontGearNum: 1, frontGear: 32, rearGearNum, rearGear
});

test("FIT parsing counts shifts and excludes paused time from time in gear", async () => {
  const summary = await parseFit(await fitFile([
    timer(0, "start"), shift(0, 1, 50), shift(10, 2, 42), shift(12, 2, 42),
    timer(20, "stopAll"), timer(100, "start"), shift(110, 1, 50), timer(115, "stopAll")
  ]));
  assert.equal(summary.shifts, 2);
  assert.deepEqual(summary.gears, [
    { gear: 1, teeth: 50, seconds: 15 },
    { gear: 2, teeth: 42, seconds: 20 }
  ]);
  assert.equal(summary.seconds, 35);
  assert.equal(await parseFit(await fitFile([timer(0, "start"), timer(9, "stopAll")])), null);
});

test("matching and selection leave doubtful or finished rides alone", () => {
  const ride = { start_date: "2025-01-01T12:00:00Z" };
  const garmin = (id, time) => ({ activityId: id, startTimeGMT: `2025-01-01 ${time}` });
  assert.equal(matchActivity(ride, [garmin(1, "12:00:05"), garmin(2, "12:04:00")]).match.activityId, 1);
  assert.equal(matchActivity(ride, [garmin(1, "12:02:00"), garmin(2, "12:03:00")]).candidates.length, 2);
  assert.deepEqual(matchActivity(ride, [garmin(1, "13:00:00")]), { candidates: [] });

  const rides = [
    { id: 1, gear_id: "b1", start_date: "2020-01-01T00:00:00Z" },
    { id: 2, gear_id: "b1", start_date: "2025-03-01T00:00:00Z" },
    { id: 3, gear_id: "b2", start_date: "2025-03-01T00:00:00Z" }
  ];
  const data = { bikes: ["b1"], rides: {}, backfilledAt: "2025-03-02T00:00:00Z", lastRunAt: null };
  assert.deepEqual(selectPending(rides, data, "refresh").map(r => r.id), [2]);
  assert.deepEqual(selectPending(rides, data, "backfill").map(r => r.id), [1, 2]);
  data.rides[1] = { status: "ok" };
  assert.deepEqual(selectPending(rides, data, "backfill").map(r => r.id), [2]);
});

test("a rate limit stops the backfill and keeps rides already imported", async () => {
  const file = await fitFile([timer(0, "start"), shift(0, 1, 50), timer(9, "stopAll")]);
  const cache = { activities: [1, 2].map(id => ({ id, gear_id: "b1", start_date: `2025-01-0${id}T12:00:00Z` })) };
  const reply = (body, status = 200) => ({
    ok: status === 200, status, json: async () => body, text: async () => "token", arrayBuffer: async () => body
  });
  const fetch = async url => {
    if (url.includes("/token")) return reply(null);
    if (url.includes("/activitylist-service/")) {
      return reply(url.includes("start=0&") ? [1, 2].map(id => ({ activityId: id, startTimeGMT: `2025-01-0${id} 12:00:00` })) : []);
    }
    return url.endsWith("/1") ? reply(file) : reply(null, 429);
  };
  let saved = 0;
  const sync = createAxsSync({ apiKey: "key", fetch, readCache: () => cache, persist: () => saved++, pause: 0 });
  sync.setBikes(["b1"]);
  sync.start("backfill");
  while (sync.status().running) await new Promise(resolve => setTimeout(resolve, 5));

  assert.equal(sync.status().failed, true);
  assert.equal(sync.status().backfilledAt, null);
  assert.equal(sync.snapshot().rides[1].status, "ok");
  assert.equal(sync.snapshot().rides[2], undefined);
  assert.equal(saved, 2);
});
