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

export function wheelSwipe(dx, elapsed) {
  if (Math.abs(dx) < 50) return { steps: 0, delay: 0 };
  const velocity = Math.abs(dx) / Math.max(elapsed, 1);
  const count = Math.min(8, Math.max(1, Math.round(Math.abs(dx) / 120 + velocity * 1.5)));
  return { steps: dx < 0 ? count : -count, delay: Math.max(90, Math.min(260, 260 - velocity * 100)) };
}

export function listenForWheelSwipes(element, { onDrag, onSwipe }) {
  let gesture = null;
  const start = event => {
    if (event.touches.length !== 1) { gesture = null; onDrag(0); return; }
    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, time: Date.now(), axis: null };
  };
  const move = event => {
    if (!gesture || event.touches.length !== 1 || event.touches[0].identifier !== gesture.id) {
      gesture = null; onDrag(0); return;
    }
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 8) gesture.axis = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
    if (gesture.axis === "horizontal") {
      if (event.cancelable) event.preventDefault();
      onDrag(dx);
    }
  };
  const end = event => {
    if (!gesture) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.id);
    if (touch && gesture.axis === "horizontal") {
      const { steps, delay } = wheelSwipe(touch.clientX - gesture.x, Date.now() - gesture.time);
      if (steps) {
        if (event.cancelable) event.preventDefault();
        onSwipe(steps, delay);
      }
    }
    gesture = null;
    onDrag(0);
  };
  const cancel = () => { gesture = null; onDrag(0); };
  element.addEventListener("touchstart", start, { passive: true });
  element.addEventListener("touchmove", move, { passive: false });
  element.addEventListener("touchend", end, { passive: false });
  element.addEventListener("touchcancel", cancel);
  return () => {
    element.removeEventListener("touchstart", start);
    element.removeEventListener("touchmove", move);
    element.removeEventListener("touchend", end);
    element.removeEventListener("touchcancel", cancel);
  };
}
