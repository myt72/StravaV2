const categories = {
  "4": { label: "Cat 4", threshold: "8,000", rank: 1 },
  "3": { label: "Cat 3", threshold: "16,000", rank: 2 },
  "2": { label: "Cat 2", threshold: "32,000", rank: 3 },
  "1": { label: "Cat 1", threshold: "64,000", rank: 4 },
  HC: { label: "HC", threshold: "80,000", rank: 5 }
};

export const formatClimbCategory = (category, fallback = "—") => categories[category]?.label ?? fallback;

export function climbCategoryDescription(category) {
  const threshold = categories[category]?.threshold;
  return threshold ? `Strava: length × avg grade > ${threshold}` : null;
}

export function segmentClimbCategories(segmentData) {
  const result = new Map();
  for (const efforts of Object.values(segmentData || {})) {
    if (!Array.isArray(efforts)) continue;
    for (const effort of efforts) {
      if (effort?.segment_id != null && categories[effort.climb_category] && !result.has(String(effort.segment_id))) {
        result.set(String(effort.segment_id), effort.climb_category);
      }
    }
  }
  return result;
}

export function climbCategoryColumn(getCategory) {
  return {
    key: "climbCategory", label: "Climb category", align: "c",
    value: row => categories[getCategory(row)]?.rank ?? null,
    render: row => formatClimbCategory(getCategory(row), ""),
    renderChild: () => null
  };
}
