import type { ExternalPlaybackInfo } from "@/lib/external-media";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export type SourceCheck = { ok: true } | { ok: false; error: string };

const CHECK_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const UNREACHABLE = "원본 링크를 확인하지 못해 파일을 지우지 않았습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.";

const INVALID_MEDIA = "원본 주소에서 재생 가능한 영상 파일을 확인하지 못했습니다. 파일을 지우지 않았습니다.";

async function hasMediaHeader(response: Response) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type && !type.startsWith("video/") && !["application/octet-stream", "binary/octet-stream", "application/ogg"].includes(type)) {
    await response.body?.cancel().catch(() => {});
    return false;
  }
  const reader = response.body?.getReader();
  if (!reader) return false;
  const header = Buffer.alloc(12);
  let length = 0;
  try {
    while (length < header.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, header.length - length);
      header.set(chunk, length);
      length += chunk.length;
    }
    return (length >= 8 && ["ftyp", "moov", "mdat", "wide"].includes(header.toString("ascii", 4, 8)))
      || (length >= 4 && (header.toString("ascii", 0, 4) === "OggS" || header.readUInt32BE(0) === 0x1a45dfa3));
  } catch {
    return false;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** 원본 확인에 실패하면 유일한 로컬 파일을 보존한다. */
export async function checkSourceAvailable(info: ExternalPlaybackInfo, fetchImpl: typeof fetch = fetch): Promise<SourceCheck> {
  if (info.kind === "youtube") {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(info.videoId)}`;
    const res = await fetchImpl(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    }).catch(() => null);
    if (!res) return { ok: false, error: UNREACHABLE };
    if (res.ok) {
      const data = await res.json().catch(() => null);
      return data?.type === "video" && typeof data.html === "string" && data.html.includes(`/embed/${info.videoId}`)
        ? { ok: true } : { ok: false, error: INVALID_MEDIA };
    }
    // oEmbed는 비공개·퍼가기 금지 영상에 401/403, 삭제된 영상에 400/404를 준다 (앱 안 YouTube 플레이어로도 못 튼다)
    if (res.status === 401 || res.status === 403) return { ok: false, error: "원본 YouTube 영상이 비공개이거나 퍼가기가 막혀 있어 링크로 재생할 수 없습니다. 파일을 지우지 않았습니다." };
    if (res.status === 400 || res.status === 404) return { ok: false, error: "원본 YouTube 영상이 삭제되었거나 찾을 수 없습니다. 파일을 지우지 않았습니다." };
    return { ok: false, error: UNREACHABLE };
  }

  if (info.kind === "external-page") {
    return { ok: false, error: "외부 사이트에서 실제 재생을 확인할 수 없어 로컬 파일을 보존했습니다." };
  }

  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  let url = info.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = validateExternalMediaUrl(url);
    if (!checked.ok) return { ok: false, error: UNREACHABLE };
    const res = await fetchImpl(checked.url, { headers: { Range: "bytes=0-4095" }, redirect: "manual", cache: "no-store", signal }).catch(() => null);
    if (!res) return { ok: false, error: UNREACHABLE };
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const next = res.headers.get("location");
      if (!next) return { ok: false, error: UNREACHABLE };
      try { url = new URL(next, checked.url).toString(); }
      catch { return { ok: false, error: UNREACHABLE }; }
      continue;
    }
    if (res.ok) return await hasMediaHeader(res) ? { ok: true } : { ok: false, error: INVALID_MEDIA };
    await res.body?.cancel().catch(() => {});
    if (res.status === 404 || res.status === 410) return { ok: false, error: "원본 주소의 영상이 사라졌습니다. 파일을 지우지 않았습니다." };
    return { ok: false, error: `원본 주소가 응답하지 않습니다(${res.status}). 파일을 지우지 않았습니다.` };
  }
  return { ok: false, error: UNREACHABLE };
}
