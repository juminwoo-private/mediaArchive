import { displayTitle } from "./format-media";

/** Prefer explicitly labelled metadata. Only split a quoted video title with a recognizable music context. */
export function featuredCaption(title: string, memo?: string | null) {
  const song = memo?.match(/^(?:곡명|노래 제목|곡 제목)[ \t]*[:：][ \t]*(.+)$/m)?.[1].trim();
  const stage = memo?.match(/^(?:무대명|행사명|공연명)[ \t]*[:：][ \t]*(.+)$/m)?.[1].trim();
  const fullTitle = displayTitle(title);
  const quoted = fullTitle.match(/(?:^|\s)(?:'(.+?)'|"([^"]+)"|‘([^’]+)’|“([^”]+)”)(?=\s|$)\s*(.*)$/u);
  const context = quoted?.[5]?.trim() ?? "";
  const musicContext = !/['"‘’“”]/u.test(context) && /뮤직비디오|직캠|페스티벌|콘서트|음악중심|인기가요|뮤직뱅크|엠카운트다운|\b(?:m\/?v|fancam|concert|festival|performance|music video)\b/i.test(context);
  const quotedSong = quoted?.slice(1, 5).find(Boolean);
  return {
    title: song || (musicContext && quotedSong?.trim()) || title,
    stage: stage || (musicContext && (!song || song === quotedSong) ? context : ""),
  };
}
