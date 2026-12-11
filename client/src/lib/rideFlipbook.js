export function flipbookRides(activities) {
  const timestamp = activity => {
    const time = Date.parse(activity.start_date);
    return Number.isFinite(time) ? time : -Infinity;
  };
  return (activities || []).filter(activity => activity?.sport_type === "Ride")
    .slice().sort((a, b) => timestamp(b) - timestamp(a));
}

export function flipbookIndex(index, direction, length) {
  return length ? ((index + direction) % length + length) % length : 0;
}

export function flipbookRideKey(rides) {
  return JSON.stringify(rides.map(ride => ride.id));
}

export function fitFlipbookTitle(stage, title, heightScale) {
  let low = 1;
  let high = Math.max(stage.clientWidth, stage.clientHeight) + 1;
  while (high - low > 1) {
    const size = Math.floor((low + high) / 2);
    title.style.fontSize = `${size}px`;
    if (title.scrollHeight * heightScale <= stage.clientHeight && title.scrollWidth <= title.clientWidth) low = size;
    else high = size;
  }
  title.style.fontSize = `${low}px`;
}
