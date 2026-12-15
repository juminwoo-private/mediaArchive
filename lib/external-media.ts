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

export interface YouTubeEmbedErrorInfo {
  code: number | null;
  reason: "restricted" | "unavailable" | "player" | "invalid" | "referrer" | "unknown";
  retryable: boolean;
  message: string;
}

/** YouTube IFrame API onError 코드를 사용자 안내 정보로 변환한다. */
export function describeYouTubeEmbedError(code?: number): YouTubeEmbedErrorInfo {
  if (code === 101 || code === 150) {
    return {
      code,
      reason: "restricted",
      retryable: false,
      message: `업로더 또는 저작권 정책으로 외부 사이트 재생이 제한된 영상입니다. (오류 ${code})`,
    };
  }
  if (code === 100) {
    return {
      code,
      reason: "unavailable",
      retryable: false,
      message: "삭제되었거나 비공개로 전환된 영상입니다. (오류 100)",
    };
  }
  if (code === 5) {
    return {
      code,
      reason: "player",
      retryable: true,
      message: "브라우저 재생 중 일시적인 오류가 발생했습니다. 다시 시도하거나 원본 사이트에서 시청하세요. (오류 5)",
    };
  }
  if (code === 2) {
    return {
      code,
      reason: "invalid",
      retryable: false,
      message: "유효하지 않은 YouTube 영상 주소입니다. (오류 2)",
    };
  }
  if (code === 153) {
    return {
      code,
      reason: "referrer",
      retryable: true,
      message: "재생 요청 출처 정보 오류로 재생하지 못했습니다. 다시 시도하거나 원본 사이트에서 시청하세요. (오류 153)",
    };
  }
  return {
    code: typeof code === "number" && Number.isFinite(code) ? code : null,
    reason: "unknown",
    retryable: true,
    message: typeof code === "number" && Number.isFinite(code)
      ? `YouTube 내장 플레이어에서 재생하지 못했습니다. (오류 ${code})`
      : "이 영상은 외부 사이트 정책상 내장 플레이어 재생이 제한되어 있습니다.",
  };
}
