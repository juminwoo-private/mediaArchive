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
 * 썸네일이 없으면 null을 반환하며, 호출 측에서 플레이스홀더를 보여준다.
 */
export function getThumbnailSrc(mediaId: string, thumbnailPath?: string | null): string | null {
  if (!thumbnailPath) return null;
  if (thumbnailPath.startsWith("http")) return thumbnailPath;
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
