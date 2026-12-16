export type SleepTimer =
  | { kind: "time"; endsAt: number }
  | { kind: "tracks"; remaining: number };

export const MAX_SLEEP_MINUTES = 24 * 60;

export function createSleepTimerSession() {
  let timer: SleepTimer | null = null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let stopPlayback: (() => void) | undefined;
  const listeners = new Set<() => void>();

  function update(next: SleepTimer | null) {
    clearTimeout(timeout);
    timeout = undefined;
    timer = next;
    listeners.forEach(listener => listener());
  }

  function stop() {
    stopped = true;
    update(null);
    stopPlayback?.();
  }

  function checkDeadline() {
    if (timer?.kind !== "time" || timer.endsAt > Date.now()) return false;
    stop();
    return true;
  }

  return {
    getTimer: () => timer,
    checkDeadline,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setMinutes(minutes: number) {
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SLEEP_MINUTES) return;
      stopped = false;
      const delay = minutes * 60_000;
      update({ kind: "time", endsAt: Date.now() + delay });
      timeout = setTimeout(stop, delay);
    },
    setTracks(remaining: number) {
      stopped = false;
      update({ kind: "tracks", remaining });
    },
    cancel() {
      update(null);
    },
    reset() {
      stopped = false;
      update(null);
    },
    registerPlaybackStop(callback: () => void) {
      stopPlayback = callback;
      return () => {
        if (stopPlayback === callback) stopPlayback = undefined;
      };
    },
    playbackStarted() {
      if (checkDeadline()) return false;
      stopped = false;
      return true;
    },
    blocksContinuation() {
      checkDeadline();
      return stopped;
    },
    trackEnded() {
      checkDeadline();
      if (timer?.kind === "tracks") {
        if (timer.remaining <= 1) stop();
        else update({ kind: "tracks", remaining: timer.remaining - 1 });
      }
      return stopped;
    },
  };
}

export type SleepTimerSession = ReturnType<typeof createSleepTimerSession>;
