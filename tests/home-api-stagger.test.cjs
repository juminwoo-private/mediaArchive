const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function browser(t) {
  const frames = new Map();
  let next = 0;
  const window = Object.assign(new EventTarget(), {
    requestAnimationFrame(callback) {
      frames.set(++next, callback);
      return next;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  global.window = window;
  global.document = Object.assign(new EventTarget(), { hidden: false });
  t.after(() => { delete global.window; delete global.document; });
  return {
    frames,
    paint() {
      const current = [...frames.values()];
      frames.clear();
      for (const callback of current) callback();
    },
  };
}

test("background work waits for a paint, runs once, and is cancellable", t => {
  const { paint, frames } = browser(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { afterFirstPaint } = modules()("lib/after-first-paint");
  const run = t.mock.fn();
  const task = afterFirstPaint(run, 80);
  paint();
  t.mock.timers.tick(80);
  assert.equal(run.mock.callCount(), 0);
  paint();
  t.mock.timers.tick(80);
  task.flush();
  assert.equal(run.mock.callCount(), 1);

  afterFirstPaint(run, 0).cancel();
  assert.equal(frames.size, 0);
  t.mock.timers.tick(1000);
  assert.equal(run.mock.callCount(), 1);
});

test("quick navigation records a visit once, and a new owner replaces the pending visit", t => {
  const { frames } = browser(t);
  const fetch = t.mock.method(global, "fetch", async () => Response.json({ newSince: null }));
  const { startVisit } = modules()("lib/use-new-since");
  startVisit("previous", true);
  startVisit("current", true);
  assert.equal(frames.size, 1);
  assert.equal(fetch.mock.callCount(), 0);
  startVisit("current");
  startVisit("current");
  assert.equal(frames.size, 0);
  assert.equal(fetch.mock.callCount(), 1);

  startVisit("leaving", true);
  window.dispatchEvent(new Event("pagehide"));
  assert.equal(frames.size, 0);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[1].arguments[1].keepalive, true);
});

test("an immediate download subscriber bypasses the deferred startup and shares its request", async t => {
  const { frames } = browser(t);
  const fetch = t.mock.method(global, "fetch", async () => Response.json({ jobs: [], active: 0 }));
  let unsubscribe;
  const { useDownloads, refreshDownloads } = modules({ react: {
    useCallback: fn => fn,
    useSyncExternalStore(subscribe, getSnapshot) {
      unsubscribe = subscribe(() => {});
      return getSnapshot();
    },
  } })("lib/use-downloads");

  useDownloads(true, true);
  assert.equal(fetch.mock.callCount(), 0);
  unsubscribe();
  assert.equal(frames.size, 0);

  useDownloads(true, true);
  const cancelDeferred = unsubscribe;
  useDownloads();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(frames.size, 0);
  await refreshDownloads();
  assert.equal(fetch.mock.callCount(), 1);
  unsubscribe();
  cancelDeferred();
});

test("an explicit download refresh starts immediately during deferred startup", async t => {
  const { frames } = browser(t);
  const fetch = t.mock.method(global, "fetch", async () => Response.json({ jobs: [], active: 0 }));
  let unsubscribe;
  const { useDownloads, refreshDownloads } = modules({ react: {
    useCallback: fn => fn,
    useSyncExternalStore(subscribe, getSnapshot) {
      unsubscribe = subscribe(() => {});
      return getSnapshot();
    },
  } })("lib/use-downloads");

  useDownloads(true, true);
  assert.equal(fetch.mock.callCount(), 0);
  await refreshDownloads();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(frames.size, 0);
  unsubscribe();
});
