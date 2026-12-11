const KEY = "strava:spectralFx";
let field = null;
let toggle = null;
let motionQuery = null;
let preference = null;

function isAnimated() {
  return preference === "on" || (preference !== "off" && !motionQuery.matches);
}

function update() {
  const animated = isAnimated();
  document.documentElement.dataset.spectralMotion = animated ? "animated" : "static";
  toggle.textContent = `Spectral: ${animated ? "animated" : "static"}`;
  toggle.setAttribute("aria-pressed", String(animated));
}

function onToggle() {
  preference = isAnimated() ? "off" : "on";
  try { localStorage.setItem(KEY, preference); } catch { /* storage unavailable */ }
  update();
}

export function start() {
  stop();
  motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  try { preference = localStorage.getItem(KEY); } catch { preference = null; }
  field = document.createElement("div");
  field.className = "spectral-field";
  field.setAttribute("data-theme-decor", "");
  field.setAttribute("aria-hidden", "true");
  document.body.prepend(field);
  toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "spectral-fx-toggle";
  toggle.setAttribute("data-theme-decor", "");
  toggle.title = "Toggle Spectral animation";
  toggle.addEventListener("click", onToggle);
  document.body.appendChild(toggle);
  motionQuery.addEventListener("change", update);
  update();
}

export function stop() {
  if (motionQuery) motionQuery.removeEventListener("change", update);
  if (toggle) { toggle.removeEventListener("click", onToggle); toggle.remove(); }
  if (field) field.remove();
  if (typeof document !== "undefined") delete document.documentElement.dataset.spectralMotion;
  field = toggle = motionQuery = preference = null;
}
