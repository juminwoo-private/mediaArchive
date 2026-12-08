import { getYouTubeVideoId } from "@/lib/media-url";
import { validateExternalMediaUrl } from "@/lib/url-safety";

const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg|ogv)$/i;

/** 로컬 파일 경로가 비어 있으면 외부 링크 전용 미디어로 판단한다. */
export function isExternalLinkPath(filePath?: string | null): boolean {
  return !filePath || !filePath.trim();
}

/** HTTP(S) 직링크 영상 파일(.mp4, .webm 등)인지 판별한다. */
export function isDirectVideoUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return DIRECT_VIDEO_EXT_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

export type ExternalPlaybackInfo =
  | { kind: "youtube"; videoId: string; embedUrl: string; sourceUrl: string }
  | { kind: "direct-video"; url: string; sourceUrl: string }
  | { kind: "external-page"; url: string; hostname: string; sourceUrl: string };

/** 원본 URL을 보고 페이지 내 재생 방식(YouTube 임베드 / 직링크 `<video>` / 외부 열기)을 결정한다. */
export function getExternalPlaybackInfo(sourceUrl?: string | null): ExternalPlaybackInfo | null {
  if (!sourceUrl || !sourceUrl.trim()) return null;
  const trimmed = sourceUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const videoId = getYouTubeVideoId(trimmed);
  if (videoId) {
    return {
      kind: "youtube",
      videoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      sourceUrl: trimmed,
    };
  }

  if (DIRECT_VIDEO_EXT_RE.test(parsed.pathname)) {
    return {
      kind: "direct-video",
      url: trimmed,
      sourceUrl: trimmed,
    };
  }

  return {
    kind: "external-page",
    url: trimmed,
    hostname: parsed.hostname.replace(/^www\./i, ""),
    sourceUrl: trimmed,
  };
}

/** 파일 삭제를 동반한 전환은 앱에서 재생 가능 여부를 확인할 수 있는 주소만 지원한다. */
export function getLinkConversionPlayback(sourceUrl?: string | null) {
  const checked = validateExternalMediaUrl(sourceUrl);
  const playback = checked.ok ? getExternalPlaybackInfo(checked.url) : null;
  return playback?.kind === "youtube" || playback?.kind === "direct-video" ? playback : null;
}

/** 메타데이터를 가져오지 못했을 때 URL에서 사람이 읽기 좋은 기본 제목을 만든다. */
export function fallbackTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      const decoded = decodeURIComponent(last).replace(/\.(mp4|webm|mov|m4v|ogg|ogv|html?|php|aspx?)$/i, "");
      const cleaned = decoded.replace(/[_-]+/g, " ").trim();
      if (cleaned && cleaned !== "watch" && cleaned !== "shorts" && cleaned !== "embed") {
        return cleaned.slice(0, 120);
      }
    }
    const host = parsed.hostname.replace(/^www\./i, "");
    if (host) return host;
  } catch {
    // ignore malformed URL
  }
  return "외부 링크 영상";
}

/** 재생목록·시작 시각을 유지하면서 다음 재생 페이지에 연속 재생 의도를 전달한다. */
export function continuationHref(href: string): string {
  const url = new URL(href, "http://localhost");
  url.searchParams.set("autoplay", "1");
  return url.pathname + url.search + url.hash;
}
