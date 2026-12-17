const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function fixture(t, actions, controlInset) {
  const prev = { window: global.window, document: global.document, localStorage: global.localStorage };
  const load = modules({});
  const { attachPlayerGestures } = load("components/usePlayerGestures.ts");
  const { setGesturePreference, getGestureSnapshot, readGesturePreferences } = load("lib/player-gestures.ts");
  const store = new Map();
  const timers = new Map();
  let handle = 0;
  global.window = new EventTarget();
  window.setTimeout = fn => { timers.set(++handle, fn); return handle; };
  window.clearTimeout = id => timers.delete(id);
  global.document = new EventTarget();
  global.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const target = {
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    removeEventListener(type) { this.listeners.delete(type); },
    getBoundingClientRect: () => ({ left: 0, bottom: 250, width: 400, height: 250 }),
    closest: () => null,
  };
  const dispose = attachPlayerGestures(target, () => actions, controlInset);
  t.after(() => { dispose(); Object.assign(global, prev); });
  function touch(type, x, y, timeStamp = 0, control = null, touches = [1], cancelable = true) {
    const point = { identifier: 1, clientX: x, clientY: y };
    const event = {
      target: control ? { closest: () => control } : target,
      touches: touches.map(identifier => ({ ...point, identifier })),
      changedTouches: [point],
      timeStamp,
      cancelable,
      preventDefault() { this.defaultPrevented = true; },
    };
    target.listeners.get("touch" + type)(event);
    return Boolean(event.defaultPrevented);
  }
  function tap(x, y, time, control) {
    touch("start", x, y, time, control);
    return touch("end", x, y, time + 30, control);
  }
  return {
    dispose, touch, tap, setGesturePreference, getGestureSnapshot, readGesturePreferences,
    frame: target,
    fireHold() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
  };
}

test("double taps on each side seek ten seconds without taking control taps", t => {
  const seeks = [];
  const f = fixture(t, { seek: delta => seeks.push(delta) }, 58);
  assert.equal(f.tap(100, 120, 0), true);
  assert.equal(f.tap(102, 118, 100), true);
  f.tap(290, 120, 500);
  f.tap(291, 120, 600);
  assert.deepEqual(seeks, [-10, 10]);
  const button = {};
  assert.equal(f.tap(100, 150, 1000, button), false);
  assert.equal(f.tap(100, 220, 1100), false);
  assert.equal(f.tap(200, 120, 1200), false);
  f.tap(100, 120, 1300);
  f.tap(294, 120, 1400);
  f.tap(295, 120, 1750);
  assert.deepEqual(seeks, [-10, 10]);
});

test("hold restores the exact playback rate on release, cancel, movement, blur and cleanup", t => {
  const { beginTemporaryPlaybackRate } = modules({})("lib/player-gestures.ts");
  let rate = 1.375;
  const f = fixture(t, {
    hold: () => beginTemporaryPlaybackRate(() => rate, value => { rate = value; }),
  });
  for (const finish of [
    () => f.touch("end", 150, 120, 400),
    () => f.touch("cancel", 150, 120),
    () => f.touch("move", 165, 120),
    () => f.touch("start", 150, 120, 380, null, [1, 2]),
    () => window.dispatchEvent(new Event("blur")),
    f.dispose,
  ]) {
    f.touch("start", 150, 120);
    f.fireHold();
    assert.equal(rate, 2);
    finish();
    assert.equal(rate, 1.375);
  }
});

test("vertical actions preserve scrolling in the opposite direction and honor individual settings", t => {
  const actions = [];
  const f = fixture(t, { minimize: () => actions.push("mini"), next: () => actions.push("next") });
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 102, 155), true);
  f.touch("end", 106, 187);
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 102, 76), false);
  f.touch("end", 106, 44);
  f.setGesturePreference("minimize", false);
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 102, 155), false);
  f.touch("end", 106, 187);
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 51, 111), true);
  f.touch("end", 33, 112);
  assert.deepEqual(actions, ["mini", "next"]);
  assert.equal(f.readGesturePreferences(f.getGestureSnapshot()).doubleTap, true);
  assert.equal(f.readGesturePreferences("invalid").minimize, true);
});

test("mini title swipes up without emitting its normal tap or consuming horizontal drags", t => {
  let restored = 0;
  const f = fixture(t, { restore: () => restored++ });
  assert.equal(f.tap(100, 120, 0, f.frame), false);
  f.touch("start", 100, 120, 100, f.frame);
  assert.equal(f.touch("move", 160, 123), false);
  f.touch("end", 169, 123);
  f.touch("start", 100, 120, 300, f.frame);
  assert.equal(f.touch("move", 102, 80), true);
  assert.equal(f.touch("end", 102, 62), true);
  f.setGesturePreference("restore", false);
  f.touch("start", 100, 120, 500, f.frame);
  assert.equal(f.touch("move", 102, 80), false);
  f.touch("end", 102, 62);
  assert.equal(restored, 1);
});

test("스크롤된 상태에서 아래로 드래그할 때는 최소화 제스처가 페이지 스크롤을 가로채지 않는다", t => {
  let minimized = 0;
  const f = fixture(t, { minimize: () => minimized++ });
  window.scrollY = 120;
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 102, 165), false);
  assert.equal(f.touch("end", 104, 195), false);
  assert.equal(minimized, 0);

  window.scrollY = 0;
  f.touch("start", 100, 110);
  assert.equal(f.touch("move", 102, 165), true);
  assert.equal(f.touch("end", 104, 195), true);
  assert.equal(minimized, 1);
});
