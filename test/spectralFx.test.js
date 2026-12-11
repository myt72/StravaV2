const test = require("node:test");
const assert = require("node:assert/strict");

test("spectral theme is selectable and has an effect lifecycle", async () => {
  const { THEMES } = await import("../client/src/lib/theme.js");
  const theme = THEMES.find(item => item.id === "spectral");
  assert.equal(theme?.label, "Spectral / Iridescence");
  assert.equal(theme?.supportsMode, false);
  assert.equal(typeof theme?.decor.start, "function");
  assert.equal(typeof theme?.decor.stop, "function");
});

test("spectral motion follows reduced motion until explicitly changed and cleans up", async () => {
  const previous = { document: global.document, window: global.window, localStorage: global.localStorage };
  const elements = [];
  const listeners = new Map();
  const motion = {
    matches: true,
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); }
  };
  let saved = null;
  const makeElement = () => ({
    attrs: {}, listeners: {}, removed: false,
    setAttribute(key, value) { this.attrs[key] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    remove() { this.removed = true; }
  });
  global.document = {
    documentElement: { dataset: {} },
    body: { prepend(el) { elements.push(el); }, appendChild(el) { elements.push(el); } },
    createElement: makeElement
  };
  global.window = { matchMedia: () => motion };
  global.localStorage = { getItem: () => saved, setItem: (key, value) => { saved = value; } };
  const fx = await import("../client/src/lib/spectralFx.js");
  try {
    fx.start();
    const [field, toggle] = elements;
    assert.equal(field.attrs["aria-hidden"], "true");
    assert.equal(toggle.attrs["aria-pressed"], "false");
    assert.equal(document.documentElement.dataset.spectralMotion, "static");
    motion.matches = false;
    listeners.get("change")();
    assert.equal(toggle.attrs["aria-pressed"], "true");
    toggle.listeners.click();
    assert.equal(saved, "off");
    assert.equal(document.documentElement.dataset.spectralMotion, "static");
    motion.matches = true;
    listeners.get("change")();
    motion.matches = false;
    listeners.get("change")();
    assert.equal(toggle.attrs["aria-pressed"], "false");
    toggle.listeners.click();
    assert.equal(saved, "on");
    motion.matches = true;
    listeners.get("change")();
    assert.equal(toggle.attrs["aria-pressed"], "true");
    fx.stop();
    assert.equal(field.removed, true);
    assert.equal(toggle.removed, true);
    assert.equal(listeners.size, 0);
    assert.equal(document.documentElement.dataset.spectralMotion, undefined);
    fx.start();
    assert.equal(elements.at(-1).attrs["aria-pressed"], "true");
  } finally {
    fx.stop();
    Object.assign(global, previous);
  }
});
