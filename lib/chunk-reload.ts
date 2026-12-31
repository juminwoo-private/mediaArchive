/**
 * 화면 조각(JS·CSS 파일) 불러오기 실패 처리.
 * 네트워크가 잠깐 끊기거나 서버를 새로 빌드한 뒤(예전 조각 파일이 사라짐) 조각 하나를 못 받으면,
 * 브라우저 안의 Next 실행기가 그 실패를 기억해 "다시 시도"·뒤로 가기·다른 화면 이동까지 계속 실패한다.
 * 페이지를 새로 고쳐야만 풀리므로 오류 화면이 대신 새로 고친다
 */

export const CHUNK_RELOAD_KEY = "media-archive:chunk-reload-at";
const RELOAD_INTERVAL_MS = 30_000;

type SessionLike = Pick<Storage, "getItem" | "setItem">;

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === "ChunkLoadError") return true;
  return typeof message === "string"
    && /ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|Failed to load chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(message);
}

/**
 * 조각 불러오기 실패면 자동 새로 고침을 해도 되는지. 30초에 한 번까지만 허용해
 * 서버가 계속 응답하지 않을 때 무한히 새로 고치지 않는다. 기록을 남길 수 없는 창에서는 하지 않는다
 */
export function shouldReloadForChunkError(error: unknown, storage: SessionLike, now = Date.now()): boolean {
  if (!isChunkLoadError(error)) return false;
  try {
    const last = Number(storage.getItem(CHUNK_RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_INTERVAL_MS) return false;
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** 오류 화면에서 부른다. 새로 고침을 시작했으면 true */
export function reloadForChunkError(error: unknown): boolean {
  if (typeof window === "undefined") return false;
  let storage: SessionLike;
  try {
    storage = window.sessionStorage;
  } catch {
    return false;
  }
  if (!shouldReloadForChunkError(error, storage)) return false;
  window.location.reload();
  return true;
}
