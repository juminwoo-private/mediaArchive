import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

const changed = "archive-scene-replay";
const subscribe = (listener: () => void) => {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
};
const empty = () => "";

export function replayProgress(previous: { time: number; seconds: number; counted: boolean }, time: number, width: number) {
  const delta = time - previous.time;
  const same = Math.floor(time / width) === Math.floor(previous.time / width);
  if (delta < 0 || delta > 2 || !same) return { time, seconds: 0, counted: false };
  const seconds = previous.seconds + delta;
  return { time, seconds, counted: previous.counted || seconds >= Math.min(1.5, width / 2) };
}

// Count only continuous playback inside a segment, never a seek across it.
export function useSceneReplays(key: string | undefined, time: number, duration: number) {
  const size = Math.max(3, Math.ceil(duration / 90));
  const index = Math.floor(time / size);
  const id = key ? "archive-plays:" + key + ":" + size : "";
  const read = () => {
    try { return id ? sessionStorage.getItem(id) ?? "" : ""; } catch { return ""; }
  };
  const raw = useSyncExternalStore(subscribe, read, empty);
  const counts = useMemo(() => raw.split(",").slice(0, 90).map(n => Math.min(999, Math.max(0, Number(n) || 0))), [raw]);
  const last = useRef({ id, time, seconds: 0, counted: false });
  useEffect(() => {
    if (!id || !Number.isFinite(duration) || time >= duration || time < 0) return;
    const previous = last.current;
    if (previous.id !== id) { last.current = { id, time, seconds: 0, counted: false }; return; }
    const next = replayProgress(previous, time, size);
    last.current = { ...next, id };
    if (previous.counted || !next.counted) return;
    const values = [...counts];
    values[index] = (values[index] || 0) + 1;
    try {
      sessionStorage.setItem(id, values.join(","));
      window.dispatchEvent(new Event(changed));
    } catch { /* Browser storage is optional. */ }
  }, [id, time, index, counts, size, duration]);
  return { counts, size };
}
