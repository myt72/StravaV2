const segmentDetails = require("./segmentDetails");
const segmentEfforts = require("./segmentEfforts");

const MAX_PAGES = 25;

async function fetchTargetSegment(id, { fetchDetail, fetchPage }) {
  const detail = await fetchDetail(id);
  if (!detail?.ok || !detail.json || typeof detail.json !== "object" || Array.isArray(detail.json)) {
    throw new Error(`Segment details request failed (HTTP ${detail?.status ?? "unknown"}).`);
  }
  const efforts = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const response = await fetchPage(id, page);
    if (!response?.ok || !Array.isArray(response.json)) {
      throw new Error(`Segment efforts request failed (HTTP ${response?.status ?? "unknown"}). Strava may require a subscription.`);
    }
    if (response.json.some(e => !e?.segment?.id || String(e.segment.id) !== id)) {
      throw new Error("Segment efforts response contained a missing or unexpected segment ID; no data was saved.");
    }
    efforts.push(...response.json);
    if (response.json.length < segmentEfforts.PER_PAGE) {
      return { detail: detail.json, efforts };
    }
  }
  throw new Error(`Segment efforts exceeded the ${MAX_PAGES}-page limit; no data was saved.`);
}

function saveTargetSegment(cache, id, result, normalize, now = new Date()) {
  cache.segmentDetails[id] = segmentDetails.normalizeSegmentDetail(result.detail, now.toISOString());
  const merged = segmentEfforts.mergeSegmentEfforts(cache.segmentData, result.efforts, normalize);
  if (merged.skipped) {
    delete cache.segmentEffortSync[id];
  } else {
    cache.segmentEffortSync[id] = {
      checkedAt: now.toISOString(), fetched: result.efforts.length, added: merged.added, skipped: 0
    };
  }
  return { fetched: result.efforts.length, ...merged };
}

module.exports = { fetchTargetSegment, saveTargetSegment };
