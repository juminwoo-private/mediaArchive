export interface LyricsSearchResult {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  lyrics: string;
  timed: boolean;
}

/** 직캠 제목의 따옴표 안 곡명, 또는 날짜·화질 등을 뺀 제목을 검색어로 제안한다. */
export function suggestLyricsQuery(title: string): string {
  const quoted = title.match(/"([^"\n]{2,100})"|“([^”\n]{2,100})”|‘(.{2,100}?)’(?=\s|$)|(?:^|\s)'(.{2,100}?)'(?=\s|$)/);
  if (quoted) return quoted.slice(1).find(Boolean)!.trim();
  return title
    .replace(/[_|]/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{6,8}\b/g, " ")
    .replace(/\b(?:\d{3,4}p|[48]k(?:\d{2}p)?|fancam|facecam|official|video|mv|live|focus)\b/gi, " ")
    .replace(/직캠|페이스캠/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 200);
}
