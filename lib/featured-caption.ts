import { displayTitle } from "./format-media";

export function featuredMusic(title: string, memo?: string | null) {
  const song = memo?.match(/^(?:곡명|노래 제목|곡 제목)[ \t]*[:：][ \t]*(.+)$/m)?.[1].trim();
  const stage = memo?.match(/^(?:무대명|행사명|공연명)[ \t]*[:：][ \t]*(.+)$/m)?.[1].trim();
  const fullTitle = displayTitle(title);
  const quoted = fullTitle.match(/(?:^|\s)(?:'(.+?)'|"([^"]+)"|‘(.+?)’|“([^”]+)”)(?=\s|$)\s*(.*)$/u);
  const context = quoted?.[5]?.trim() ?? "";
  const artistPrefix = quoted ? fullTitle.slice(0, quoted.index).replace(/^\d{6,8}\s+/, "").trim() : "";
  const musicContext = !/['"‘’“”]/u.test(context) && (/뮤직비디오|직캠|페이스캠|페스티벌|콘서트|음악중심|인기가요|뮤직뱅크|엠카운트다운|\b(?:m\/?v|fancam|face\s?cam|inkigayo|concert|festival|performance|music video)\b/i.test(context) || /^official video$/i.test(context));
  const quotedSong = musicContext ? quoted?.slice(1, 5).find(Boolean)?.trim() : undefined;
  return {
    song: song || quotedSong,
    stage: stage || (quotedSong && (!song || song === quotedSong) ? context : ""),
    artistPrefix: quotedSong && (!song || song === quotedSong) ? artistPrefix : "",
  };
}

/** Prefer explicitly labelled metadata. Only split a quoted video title with a recognizable music context. */
export function featuredCaption(title: string, memo?: string | null) {
  const music = featuredMusic(title, memo);
  return { title: music.song || title, stage: music.stage };
}

export function featuredTitleParts(title: string) {
  const suffix = title.match(/\s+(?:\(([^()]*)\)|\[([^\[\]]*)\])$/u);
  const credit = suffix?.[1] ?? suffix?.[2] ?? "";
  return suffix && /^(?:feat|ft|narr|prod)\.?\s+\S/iu.test(credit)
    ? { title: title.slice(0, suffix.index), credit }
    : { title, credit: "" };
}
