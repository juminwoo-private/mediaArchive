import { MAX_LYRICS_LENGTH, parseLyrics } from "@/lib/lyrics";
import type { LyricsSearchResult } from "@/lib/lyrics-search-shared";

export class LyricsSearchError extends Error {
  constructor(message: string, public status = 502, public retryAfter?: number) { super(message); }
}

let queue: Promise<unknown> = Promise.resolve();
let nextRequestAt = 0;
let retryAt = 0;

function retrySeconds(header: string | null, fallback: number): number {
  if (!header) return fallback;
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, seconds) : fallback;
}

function records(data: unknown): LyricsSearchResult[] {
  if (!Array.isArray(data)) throw new LyricsSearchError("가사 검색 서비스의 응답을 읽지 못했습니다.");
  const seen = new Set<number>();
  const results: LyricsSearchResult[] = [];
  for (const value of data.slice(0, 20)) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    if (!Number.isSafeInteger(row.id) || (row.id as number) <= 0 || typeof row.trackName !== "string" || typeof row.artistName !== "string" || row.instrumental === true) continue;
    const id = row.id as number;
    if (seen.has(id)) continue;
    let lyrics = "", timed = false;
    for (const [index, candidate] of [row.syncedLyrics, row.plainLyrics].entries()) {
      if (typeof candidate !== "string" || !candidate.trim() || candidate.length > MAX_LYRICS_LENGTH) continue;
      try {
        const parsed = parseLyrics(candidate);
        if (index === 0 && parsed.cues.length === 0) continue;
        lyrics = parsed.text;
        timed = parsed.cues.length > 0;
        break;
      } catch { /* 잘못된 시간 가사는 일반 가사로 대체한다. */ }
    }
    if (!lyrics) continue;
    seen.add(id);
    results.push({ id, title: row.trackName.slice(0, 300), artist: row.artistName.slice(0, 300), album: typeof row.albumName === "string" ? row.albumName.slice(0, 300) : "", duration: typeof row.duration === "number" && Number.isFinite(row.duration) && row.duration > 0 ? row.duration : 0, lyrics, timed });
  }
  return results.sort((a, b) => Number(b.timed) - Number(a.timed));
}

/** 고정된 공급원만 호출하고 요청을 순차 실행한다. 공급원의 Retry-After 동안은 재호출하지 않는다. */
export async function searchLyrics(query: string): Promise<LyricsSearchResult[]> {
  const q = query.replace(/\s+/g, " ").trim();
  if (!q || q.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) throw new LyricsSearchError("곡명·가수를 200자 이하로 입력해 주세요.", 400);
  const pending = queue.then(async () => {
    if (Date.now() < retryAt) throw new LyricsSearchError("가사 검색 요청이 많습니다. 잠시 후 다시 검색해 주세요.", 429, Math.ceil((retryAt - Date.now()) / 1000));
    const delay = nextRequestAt - Date.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    const url = new URL("https://lrclib.net/api/search");
    url.searchParams.set("q", q);
    let response: Response;
    try {
      response = await fetch(url, { cache: "no-store", headers: { "Lrclib-Client": "MediaArchive/0.1.0 (http://localhost:7777)" }, signal: AbortSignal.timeout(12_000) });
    } catch { throw new LyricsSearchError("가사 검색 서비스에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 검색해 주세요.", 504); }
    finally { nextRequestAt = Date.now() + 300; }
    if (response.status === 429 || response.status === 503) {
      const retryAfter = retrySeconds(response.headers.get("Retry-After"), response.status === 429 ? 60 : 5);
      retryAt = Date.now() + retryAfter * 1000;
      throw new LyricsSearchError("가사 검색 서비스가 잠시 사용량을 제한하고 있습니다. 잠시 후 다시 검색해 주세요.", response.status, retryAfter);
    }
    if (!response.ok) throw new LyricsSearchError("가사 검색 서비스에서 오류가 발생했습니다. 잠시 후 다시 검색해 주세요.");
    try { return records(await response.json()); }
    catch (error) {
      if (error instanceof LyricsSearchError) throw error;
      throw new LyricsSearchError("가사 검색 서비스의 응답을 읽지 못했습니다.");
    }
  });
  queue = pending.catch(() => {});
  return pending;
}
