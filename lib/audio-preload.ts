// 음성만 듣기: 지금 곡과 다음 몇 곡의 소리 파일을 통째로 받아 둔다 (재생 화면 전용).
// 브라우저는 앞으로 3분 남짓만 받아 두고 나머지는 그때그때 받으므로, 화면을 끈 휴대폰의 통신이 끊기면 소리도 끊긴다.
import { requestAudioCopy } from "@/lib/audio-copy-request";

// 이보다 큰 소리 파일(약 30분 넘는 영상)은 메모리와 데이터를 많이 써서 받아 두지 않고 지금처럼 이어 받으며 튼다
const MAX_BYTES = 32 * 1024 * 1024;
const COPY_POLL_MS = 5_000;
const RETRY_MS = 3_000;
// 이만큼 아무것도 오지 않으면 끊긴 연결로 보고 다시 잇는다
const STALL_MS = 15_000;
const REACH_TIMEOUT_MS = 5_000;

interface Entry {
  controller: AbortController;
  /** 서버에 소리 파일이 있음 */
  ready: boolean;
  /** 다 받은 소리 파일의 주소 (blob:) */
  url?: string;
  /** 다 받았거나 받지 않기로 함 */
  done: Promise<void>;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** 소리 파일 전체를 받는다. 끊기면 받은 데부터 이어 받고, 너무 크거나 받을 수 없으면 null */
async function downloadAudio(id: string, signal: AbortSignal): Promise<Blob | null> {
  const src = `/api/stream?id=${encodeURIComponent(id)}&type=video&q=audio`;
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  let total = 0;
  while (!signal.aborted) {
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    signal.addEventListener("abort", stop);
    let stall = setTimeout(stop, STALL_MS);
    try {
      const response = await fetch(src, { signal: attempt.signal, headers: received ? { Range: `bytes=${received}-` } : undefined });
      if (response.status < 500) {
        if (!response.ok || !response.body) return null;
        const size = Number(response.status === 206 ? response.headers.get("content-range")?.split("/")[1] : response.headers.get("content-length"));
        if (response.status !== 206 || size !== total) {
          // 처음 받거나, 그사이 파일이 바뀌어 이어 받을 수 없다
          const partial = response.status === 206;
          chunks = [];
          received = 0;
          total = size;
          if (!(size > 0 && size <= MAX_BYTES)) return null;
          if (partial) continue;
        }
        const reader = response.body.getReader();
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          clearTimeout(stall);
          stall = setTimeout(stop, STALL_MS);
          chunks.push(part.value);
          received += part.value.length;
        }
        if (received === total) return new Blob(chunks, { type: "audio/mp4" });
      }
    } catch { /* 통신이 끊김: 아래에서 잠시 뒤 이어 받는다 */ } finally {
      clearTimeout(stall);
      signal.removeEventListener("abort", stop);
      stop();
    }
    await wait(RETRY_MS);
  }
  return null;
}

/** 플레이어 하나가 쓰는 소리 파일 보관함. onMissing: 받으려던 영상의 파일이 서버에 없을 때 */
export function createAudioPreloader(onMissing?: (id: string) => void) {
  const entries = new Map<string, Entry>();

  const discard = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    entry.controller.abort();
    if (entry.url) URL.revokeObjectURL(entry.url);
  };

  const start = (id: string, before: Promise<void>) => {
    const controller = new AbortController();
    const { signal } = controller;
    const entry: Entry = { controller, ready: false, done: Promise.resolve() };
    entry.done = (async () => {
      while (!entry.ready) {
        const answer = await requestAudioCopy(id);
        if (signal.aborted || answer === "unavailable") return;
        if (answer === "missing") return onMissing?.(id);
        if (answer === "ready") entry.ready = true;
        else await wait(COPY_POLL_MS);
        if (signal.aborted) return;
      }
      await before;
      const blob = signal.aborted ? null : await downloadAudio(id, signal);
      if (blob && !signal.aborted) entry.url = URL.createObjectURL(blob);
    })();
    entries.set(id, entry);
    return entry;
  };

  return {
    /** 이 곡들만 앞에서부터 차례로 받아 두고 나머지는 버린다 */
    keep(ids: string[]) {
      for (const id of [...entries.keys()]) if (!ids.includes(id)) discard(id);
      let before = Promise.resolve();
      for (const id of ids) before = (entries.get(id) ?? start(id, before)).done;
    },
    isReady: (id: string) => entries.get(id)?.ready ?? false,
    urlOf: (id: string) => entries.get(id)?.url,
    /** 받기가 끝나면 그 주소 (받지 못했으면 undefined) */
    async loaded(id: string) {
      const entry = entries.get(id);
      await entry?.done;
      return entries.get(id) === entry ? entry?.url : undefined;
    },
    discard,
  };
}

/** 서버에 닿는지. 끊긴 채 페이지를 옮기면 브라우저 오류 화면으로 바뀌어 듣던 소리까지 멈추므로 먼저 확인한다 */
export const serverReachable = () =>
  fetch("/manifest.webmanifest", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(REACH_TIMEOUT_MS) }).then(response => response.ok, () => false);
