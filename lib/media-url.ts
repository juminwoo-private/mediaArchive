import { isBilibiliThumbnailUrl, normalizeExternalMediaUrl } from "./url-safety";

// 썸네일 파일이 바뀌면(다시 받기·경로 수정) 주소도 바뀌도록 경로를 짧은 해시로 붙인다.
// 덕분에 /api/stream이 썸네일을 오래 캐시하게 해도 옛 이미지가 남지 않는다.
function hashPath(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/**
 * 화면에 표시할 썸네일 URL을 만든다.
 * 로컬 경로는 파일명에 '#' 등이 있어도 URL이 깨지지 않도록 항상 /api/stream을 거친다.
 * Bilibili 썸네일은 Referer가 붙으면 막히는데 <video poster>에는 Referer를 뺄 방법이 없어, /api/stream을 거쳐 Referer 없이 받게 한다 (next.config.ts).
 * 썸네일이 없으면 null을 반환하며, 호출 측에서 플레이스홀더를 보여준다.
 */
export function getThumbnailSrc(mediaId: string, thumbnailPath?: string | null): string | null {
  if (!thumbnailPath) return null;
  if (thumbnailPath.startsWith("http") && !isBilibiliThumbnailUrl(thumbnailPath)) return thumbnailPath;
  return `/api/stream?id=${mediaId}&type=thumb&v=${hashPath(thumbnailPath)}`;
}

/** 인물 프로필 사진 URL. 사진을 바꾸면 경로가 바뀌어 주소도 바뀐다. 없으면 null */
export function personImageSrc(person: { id: string; profileImage?: string | null }): string | null {
  return person.profileImage ? `/api/persons/${person.id}/image?v=${hashPath(person.profileImage)}` : null;
}

/**
 * YouTube 주소 형식(watch·youtu.be·shorts·embed·live)과 부가 파라미터(t, list 등)에 상관없이
 * 11자리 영상 ID를 뽑는다. YouTube 주소가 아니면 null.
 */
export function getYouTubeVideoId(url: string): string | null {
  const match = url.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return match ? match[1] : null;
}

function bilibiliMediaKey(url: string): { path: string; part: string } | null {
  try {
    const parsed = new URL(normalizeExternalMediaUrl(url));
    if (!/^(?:www\.|m\.)?bilibili\.com$/i.test(parsed.hostname)) return null;
    const match = parsed.pathname.match(/^(\/(?:video\/(?:BV[0-9A-Za-z]+|av\d+)|bangumi\/play\/(?:ep|ss)\d+))/i);
    if (!match) return null;
    const p = parsed.searchParams.get("p");
    const part = p && /^(?:[2-9]\d*|[1-9]\d+)$/.test(p) ? p : "1";
    return { path: match[1], part };
  } catch {
    return null;
  }
}

/**
 * 같은 영상의 원본 주소를 찾는 조건. where로 DB에서 추린 뒤 matches로 확정한다.
 * YouTube는 영상 ID가 같으면, Bilibili는 영상 ID·파트가 같으면(언어 경로·공유 파라미터 무관), 그 외 사이트는 주소가 같을 때만 같은 영상으로 본다.
 */
export function sameVideoUrl(url: string): { where: string | { contains: string }; matches: (stored: string) => boolean } {
  const videoId = getYouTubeVideoId(url);
  if (videoId) return { where: { contains: videoId }, matches: stored => getYouTubeVideoId(stored) === videoId };
  const normalized = normalizeExternalMediaUrl(url);
  const bili = bilibiliMediaKey(normalized);
  if (bili) {
    return {
      where: { contains: bili.path },
      matches: stored => {
        const storedBili = bilibiliMediaKey(stored);
        return Boolean(storedBili && storedBili.path.toLowerCase() === bili.path.toLowerCase() && storedBili.part === bili.part);
      },
    };
  }
  return { where: url, matches: stored => stored === url || normalizeExternalMediaUrl(stored) === normalized };
}
