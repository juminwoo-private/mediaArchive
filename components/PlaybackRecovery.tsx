import styles from "./PlaybackRecovery.module.css";

export type PlaybackAvailability = {
  status: "available" | "unavailable" | "missing" | "link";
  originalUrl?: string;
  canReconnect: boolean;
};

export type PlaybackRecoveryState =
  | { phase: "checking" | "reloading" }
  | { phase: "retrying" | "stopped"; availability: PlaybackAvailability | null };

const RETRY_DELAYS = [1000, 2500, 5000] as const;

function waitForRetry(delay: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    signal.addEventListener("abort", done, { once: true });
  });
}

export async function probePlaybackRecovery(
  probe: (signal: AbortSignal) => Promise<PlaybackAvailability | null>,
  signal: AbortSignal,
  onRetry: (availability: PlaybackAvailability) => void,
  wait = waitForRetry,
) {
  let shouldReload = false;
  for (let attempt = 0; !signal.aborted; attempt++) {
    const availability = await probe(signal);
    if (signal.aborted) return null;
    const delay = RETRY_DELAYS[attempt];
    if (availability?.status !== "unavailable" || delay === undefined) return { availability, shouldReload };
    shouldReload = true;
    onRetry(availability);
    await wait(delay, signal);
  }
  return null;
}

export async function fetchPlaybackAvailability(mediaId: string, signal: AbortSignal): Promise<PlaybackAvailability | null> {
  try {
    const response = await fetch(`/api/media/${encodeURIComponent(mediaId)}/availability`, { cache: "no-store", signal });
    if (!response.ok) return null;
    const data: PlaybackAvailability = await response.json();
    if (!["available", "unavailable", "missing", "link"].includes(data.status)) return null;
    return data;
  } catch {
    return null;
  }
}

export default function PlaybackRecovery({ state, onRetry, onNext }: {
  state: PlaybackRecoveryState;
  onRetry: () => void;
  onNext?: () => void;
}) {
  const availability = "availability" in state ? state.availability : null;
  const message = state.phase === "checking" ? "저장소 연결을 확인하는 중입니다."
    : state.phase === "retrying" ? "저장소 연결이 끊겼습니다. 다시 확인하는 중입니다."
      : state.phase === "reloading" ? "영상 재생을 복구하는 중입니다."
        : availability?.status === "unavailable" ? "저장소에 연결할 수 없습니다."
          : availability?.status === "missing" ? "보관된 영상 파일을 찾을 수 없습니다."
            : "이 영상을 불러올 수 없습니다.";
  return (
    <div className={styles.recovery} onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}>
      <p role="status">{message}</p>
      <div className={styles.actions}>
        {(state.phase === "retrying" || (state.phase === "stopped" && (!availability || availability.status === "unavailable"))) &&
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>다시 시도</button>}
        {availability?.originalUrl &&
          <a className="btn btn-ghost btn-sm" href={availability.originalUrl} target="_blank" rel="noreferrer">원본 링크</a>}
        {availability?.status === "missing" && availability.canReconnect &&
          <a className="btn btn-ghost btn-sm" href="/settings#media-reconnect">경로 다시 연결</a>}
        {onNext && <button type="button" className="btn btn-ghost btn-sm" onClick={onNext}>다음 영상</button>}
      </div>
    </div>
  );
}
