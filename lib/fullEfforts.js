const isRide = a => a && a.sport_type === "Ride";

function ridesNeedingFull(activities, marks) {
  return (activities || [])
    .filter(a => isRide(a) && !(marks && marks[a.id]));
}

function mergeFullEfforts(existing, fresh) {
  const merged = [...(fresh || [])];
  const keys = new Set(merged.map(e => `${e.segment_id}|${e.start_date}`));
  for (const e of existing || []) {
    if (!e) continue;
    const key = `${e.segment_id}|${e.start_date}`;
    if (keys.has(key)) continue;
    merged.push(e);
    keys.add(key);
  }
  return merged;
}

async function fetchRide(id, fetchActivity, normalize) {
  const res = await fetchActivity(id);
  if (res.status === 429) return { rateLimited: true };
  if (!res.ok) throw new Error(`Activity ${id}: Strava returned HTTP ${res.status}`);
  const detail = await res.json();
  if (!Array.isArray(detail?.segment_efforts)) {
    throw new Error(`Activity ${id}: response has no segment_efforts array`);
  }
  return { efforts: detail.segment_efforts.map(normalize) };
}

module.exports = { ridesNeedingFull, mergeFullEfforts, fetchRide };
