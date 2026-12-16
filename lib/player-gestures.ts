export const gestureOptions = [
  ["doubleTap", "양옆을 두 번 눌러 10초 이동"],
  ["hold", "길게 눌러 2배속으로 재생"],
  ["minimize", "아래로 밀어 작은 창으로 전환"],
  ["restore", "작은 창 제목을 위로 밀어 확대"],
  ["trackSwipe", "좌우로 밀어 이전·다음 영상으로 이동"],
] as const;

type Gesture = typeof gestureOptions[number][0];
type GesturePreferences = Record<Gesture, boolean>;
const preferenceKey = "media-archive:player-gestures";

export function getGestureSnapshot() {
  try { return localStorage.getItem(preferenceKey); } catch { return null; }
}

export function readGesturePreferences(raw = getGestureSnapshot()): GesturePreferences {
  let saved: Partial<GesturePreferences> | null = null;
  try { saved = JSON.parse(raw ?? "null"); } catch { /* 기본값을 사용한다. */ }
  return {
    doubleTap: saved?.doubleTap !== false,
    hold: saved?.hold !== false,
    minimize: saved?.minimize !== false,
    restore: saved?.restore !== false,
    trackSwipe: saved?.trackSwipe !== false,
  };
}

export function setGesturePreference(key: Gesture, enabled: boolean) {
  try {
    localStorage.setItem(preferenceKey, JSON.stringify({ ...readGesturePreferences(), [key]: enabled }));
    window.dispatchEvent(new Event(preferenceKey));
  } catch { /* 브라우저에서 저장소를 사용할 수 없는 경우 */ }
}

export function subscribeToGesturePreferences(listener: () => void) {
  window.addEventListener(preferenceKey, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(preferenceKey, listener);
    window.removeEventListener("storage", listener);
  };
}

export function beginTemporaryPlaybackRate(read: () => number, write: (rate: number) => void) {
  const previous = read();
  write(2);
  return () => write(previous);
}
