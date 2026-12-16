const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchTargetSegment, saveTargetSegment } = require("../lib/targetSegment");

const effort = (activity, start) => ({ activity: { id: activity }, segment: { id: 7 }, start_date: start });
const norm = e => ({ segment_id: e.segment.id, start_date: e.start_date });
const detail = async () => ({ ok: true, status: 200, json: { distance: 500, map: { polyline: "abc" } } });

test("fetches a specified segment and all effort pages, then merges without marking missing rides complete", async () => {
  const first = Array.from({ length: 200 }, (_, i) => effort(1, `d${i}`));
  const result = await fetchTargetSegment("7", {
    fetchDetail: detail,
    fetchPage: async (id, page) => {
      assert.equal(id, "7");
      return { ok: true, status: 200, json: page === 1 ? first : [effort(2, "other")] };
    }
  });
  const cache = { segmentDetails: {}, segmentEffortSync: { "7": { checkedAt: "old" } }, segmentData: { "1": [{ segment_id: 7, start_date: "d0" }] } };
  assert.deepEqual(saveTargetSegment(cache, "7", result, norm, new Date("2026-01-01T00:00:00Z")), { fetched: 201, added: 199, skipped: 1 });
  assert.equal(cache.segmentData["1"].length, 200);
  assert.equal(cache.segmentData["2"], undefined);
  assert.equal(cache.segmentDetails["7"].polyline, "abc");
  assert.equal(cache.segmentEffortSync["7"], undefined);
  cache.segmentData["2"] = [];
  assert.deepEqual(saveTargetSegment(cache, "7", result, norm), { fetched: 201, added: 1, skipped: 0 });
  assert.equal(cache.segmentEffortSync["7"].fetched, 201);
});

test("fetch errors and incomplete or wrong effort data fail explicitly", async () => {
  await assert.rejects(fetchTargetSegment("7", { fetchDetail: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
  await assert.rejects(fetchTargetSegment("7", { fetchDetail: detail, fetchPage: async () => ({ ok: false, status: 429 }) }), /HTTP 429/);
  await assert.rejects(fetchTargetSegment("7", { fetchDetail: detail, fetchPage: async () => ({ ok: true, status: 200, json: [effort(1, "d"), { segment: { id: 8 } }] }) }), /unexpected segment ID/);
  await assert.rejects(fetchTargetSegment("7", { fetchDetail: detail, fetchPage: async () => ({ ok: true, status: 200, json: Array(200).fill(effort(1, "d")) }) }), /page limit/);
});
