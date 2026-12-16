const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { createSleepTimerSession, MAX_SLEEP_MINUTES } = modules()("lib/sleep-timer.ts");

test("the time limit follows the active player and blocks autoplay at its deadline", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const session = createSleepTimerSession();
  const stopLocal = t.mock.fn();
  const stopYouTube = t.mock.fn();
  const detach = session.registerPlaybackStop(stopLocal);
  session.setMinutes(15);
  t.mock.timers.tick(14 * 60_000);
  assert.deepEqual(session.getTimer(), { kind: "time", endsAt: 901_000 });
  assert.equal(session.trackEnded(), false);

  session.registerPlaybackStop(stopYouTube);
  detach();
  t.mock.timers.tick(60_000);
  assert.equal(stopLocal.mock.callCount(), 0);
  assert.equal(stopYouTube.mock.callCount(), 1);
  assert.equal(session.getTimer(), null);
  assert.equal(session.blocksContinuation(), true);
  assert.equal(session.trackEnded(), true);
  assert.equal(session.playbackStarted(), true);
  assert.equal(session.blocksContinuation(), false);
});

test("the completed-track timer counts only natural ends, including a repeat", t => {
  const session = createSleepTimerSession();
  const stop = t.mock.fn();
  session.registerPlaybackStop(stop);
  session.setTracks(3);

  assert.equal(session.playbackStarted(), true);
  assert.deepEqual(session.getTimer(), { kind: "tracks", remaining: 3 });
  assert.equal(session.trackEnded(), false);
  assert.deepEqual(session.getTimer(), { kind: "tracks", remaining: 2 });
  assert.equal(session.playbackStarted(), true);
  assert.equal(session.trackEnded(), false);
  assert.equal(session.playbackStarted(), true);
  assert.equal(session.trackEnded(), true);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(session.getTimer(), null);

  session.setTracks(1);
  assert.equal(session.trackEnded(), true);
  assert.equal(stop.mock.callCount(), 2);
});

test("invalid limits, timer replacement, cancellation and session close leave no old deadline", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const session = createSleepTimerSession();
  const stop = t.mock.fn();
  session.registerPlaybackStop(stop);
  for (const minutes of [NaN, 0, -1, 1.5, MAX_SLEEP_MINUTES + 1]) session.setMinutes(minutes);
  assert.equal(session.getTimer(), null);
  session.setMinutes(1);
  session.setTracks(1);
  t.mock.timers.tick(60_000);
  assert.equal(stop.mock.callCount(), 0);
  session.setMinutes(1);
  session.cancel();
  session.setMinutes(1);
  session.reset();
  t.mock.timers.tick(60_000);
  assert.equal(session.getTimer(), null);
  assert.equal(stop.mock.callCount(), 0);
});

test("a natural end checks the wall clock before auto-next when browser timers are throttled", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const session = createSleepTimerSession();
  const stop = t.mock.fn();
  session.registerPlaybackStop(stop);
  session.setMinutes(1);
  t.mock.timers.setTime(65_000);
  assert.equal(session.trackEnded(), true);
  t.mock.timers.tick(1);
  assert.equal(stop.mock.callCount(), 1);
});
