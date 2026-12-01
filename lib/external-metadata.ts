import { getYouTubeVideoId } from "@/lib/media-url";
import { fallbackTitleFromUrl, isDirectVideoUrl } from "@/lib/external-media";
import { fetchChapters, getMetadata } from "@/lib/downloader";
import { parseChapterLines } from "@/lib/chapter-parse";
import type { ChapterInput } from "@/lib/media-markers";

export interface QuickLinkMetadata {
  title: string;
  thumbnailUrl: string | null;
  durationSec: number | null;
  publishedDate?: string | null;
  chapters?: ChapterInput[];
}

/** ISO-8601 길이(PT1H2M3S)를 초 단위 정수로 바꾼다. */
function parseIso8601Duration(iso?: string): number | null {
  if (!iso) return null;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function youtubeFallbackThumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/**
 * 링크 전용 등록 시 빠르게 제목·썸네일·길이를 가져온다.
 * - YouTube: YOUTUBE_API_KEY가 있으면 Data API v3 사용, 없으면 공개 oEmbed + ytimg 썸네일 사용 (yt-dlp 실행 없음)
 * - 직링크 영상(.mp4 등): 파일명 기반 제목 즉시 반환
 * - 그 외 웹페이지: yt-dlp 메타데이터를 시도하고 실패해도 URL 기반 제목으로 안전하게 폴백
 */
export async function fetchQuickLinkMetadata(url: string): Promise<QuickLinkMetadata> {
  const videoId = getYouTubeVideoId(url);
  if (videoId) {
    const fallbackThumb = youtubeFallbackThumbnail(videoId);
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();

    if (apiKey) {
      try {
        const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(apiUrl, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const item = Array.isArray(data?.items) ? data.items[0] : null;
          if (item?.snippet) {
            const thumbs = item.snippet.thumbnails ?? {};
            const thumbUrl =
              thumbs.maxres?.url ||
              thumbs.standard?.url ||
              thumbs.high?.url ||
              thumbs.medium?.url ||
              thumbs.default?.url ||
              fallbackThumb;
            const durationSec = parseIso8601Duration(item.contentDetails?.duration);
            const description = typeof item.snippet.description === "string" ? item.snippet.description : "";
            const descChapters = description ? parseChapterLines(description, durationSec) : [];
            return {
              title: typeof item.snippet.title === "string" && item.snippet.title.trim()
                ? item.snippet.title.trim()
                : fallbackTitleFromUrl(url),
              thumbnailUrl: thumbUrl,
              durationSec,
              publishedDate: typeof item.snippet.publishedAt === "string"
                ? item.snippet.publishedAt.slice(0, 10)
                : null,
              chapters: descChapters.length >= 2 ? descChapters : undefined,
            };
          }
        }
      } catch {
        // 공식 API 실패 시 공개 oEmbed로 폴백
      }
    }

    try {
      const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
      const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        return {
          title: typeof data?.title === "string" && data.title.trim()
            ? data.title.trim()
            : fallbackTitleFromUrl(url),
          thumbnailUrl: typeof data?.thumbnail_url === "string" && data.thumbnail_url.startsWith("https://")
            ? data.thumbnail_url
            : fallbackThumb,
          durationSec: null,
          publishedDate: null,
        };
      }
    } catch {
      // 네트워크 실패 시 기본 썸네일로 폴백
    }

    return {
      title: fallbackTitleFromUrl(url),
      thumbnailUrl: fallbackThumb,
      durationSec: null,
      publishedDate: null,
    };
  }

  if (isDirectVideoUrl(url)) {
    return {
      title: fallbackTitleFromUrl(url),
      thumbnailUrl: null,
      durationSec: null,
      publishedDate: null,
    };
  }

  try {
    const meta = await getMetadata(url);
    return {
      title: meta.title?.trim() || fallbackTitleFromUrl(url),
      thumbnailUrl: meta.thumbnailUrl?.startsWith("https://") ? meta.thumbnailUrl : null,
      durationSec: meta.durationSec ?? null,
      publishedDate: null,
    };
  } catch {
    return {
      title: fallbackTitleFromUrl(url),
      thumbnailUrl: null,
      durationSec: null,
      publishedDate: null,
    };
  }
}

/** YouTube 설명란 타임스탬프(API 키 있을 때) 또는 yt-dlp에서 원본 챕터를 가져온다. */
export async function fetchYouTubeChaptersFast(url: string, durationSec?: number | null): Promise<ChapterInput[]> {
  const videoId = getYouTubeVideoId(url);
  if (videoId && process.env.YOUTUBE_API_KEY?.trim()) {
    const meta = await fetchQuickLinkMetadata(url).catch(() => null);
    if (meta?.chapters && meta.chapters.length > 0) {
      if (durationSec && durationSec > meta.chapters[meta.chapters.length - 1].startSec) {
        const next = [...meta.chapters];
        next[next.length - 1] = { ...next[next.length - 1], endSec: durationSec };
        return next;
      }
      return meta.chapters;
    }
  }
  try {
    return await fetchChapters(url);
  } catch {
    return [];
  }
}
