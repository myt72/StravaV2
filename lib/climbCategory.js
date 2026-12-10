/**
 * Strava climb categories: score = segment length (m) x average grade (%).
 * Above 8,000 = Cat 4, 16,000 = Cat 3, 32,000 = Cat 2, 64,000 = Cat 1, 80,000 = HC.
 */

const THRESHOLDS = [
  { category: "HC", min: 80000 },
  { category: "1", min: 64000 },
  { category: "2", min: 32000 },
  { category: "3", min: 16000 },
  { category: "4", min: 8000 }
];

const finite = v => (typeof v === "number" && Number.isFinite(v) ? v : null);

function climbScore(distance, averageGrade) {
  const d = finite(distance);
  const g = finite(averageGrade);
  if (d == null || g == null || d <= 0 || g <= 0) return null;
  return Math.round(d * g * 10) / 10;
}

/** Category string ("4", "3", "2", "1", "HC") or null when the score does not exceed 8,000. */
function climbCategory(distance, averageGrade) {
  const score = climbScore(distance, averageGrade);
  if (score == null) return null;
  const hit = THRESHOLDS.find(t => score > t.min);
  return hit ? hit.category : null;
}

/** Sets climb_score / climb_category on an effort in place; returns true when anything changed. */
function applyClimbCategory(effort) {
  if (!effort || typeof effort !== "object") return false;
  const score = climbScore(effort.distance, effort.average_grade);
  const category = climbCategory(effort.distance, effort.average_grade);
  const changed = effort.climb_score !== score || effort.climb_category !== category;
  effort.climb_score = score;
  effort.climb_category = category;
  return changed;
}

/** Backfills every effort in a cache's segmentData. Returns counts. */
function backfillCache(cache) {
  const stats = { efforts: 0, updated: 0, categorized: 0 };
  Object.values((cache && cache.segmentData) || {}).forEach(efforts => {
    if (!Array.isArray(efforts)) return;
    efforts.forEach(effort => {
      if (!effort || typeof effort !== "object") return;
      stats.efforts += 1;
      if (applyClimbCategory(effort)) stats.updated += 1;
      if (effort.climb_category) stats.categorized += 1;
    });
  });
  return stats;
}

module.exports = { THRESHOLDS, climbScore, climbCategory, applyClimbCategory, backfillCache };
