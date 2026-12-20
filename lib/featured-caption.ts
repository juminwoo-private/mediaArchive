import { displayTitle } from "./format-media";

/** 메모에 "곡명: …"으로 적어 둔 곡명 */
const memoSong = (memo?: string | null) => memo?.match(/^(?:곡명|노래 제목|곡 제목)[ \t]*[:：][ \t]*(.+)$/m)?.[1].trim();

export function featuredMusic(title: string, memo?: string | null) {
  const song = memoSong(memo);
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

/**
 * 아주 좁은 칸(휴대폰 바인더 카드)에 쓰는 짧은 제목. 인물은 카드 아래 줄에 따로 보인다.
 * 1) 메모의 "곡명: …"  2) 직캠 제목의 따옴표 곡명("키야 'Delulu' 직캠" → Delulu)
 * 3) 그 밖에는 앞 날짜·앞 따옴표 꼬리표('COMEBACK' 등)를 떼고, 뒤의 [ … ]·|·#·⭐·" l "·@ 뒤 방송 정보를 뗀다.
 * 음악방송 제목의 따옴표는 꼬리표인 경우가 많아('최초 공개') 직캠이 아니면 곡명으로 보지 않는다
 */
export function shortCardTitle(title: string, memo?: string | null) {
  const song = memoSong(memo);
  if (song) return song;
  const full = displayTitle(title);
  // 닫는 따옴표 뒤가 띄어쓰기·끝·괄호일 때만 닫힌 것으로 본다 ('It's Me'의 가운데 ' 때문)
  const fancamSong = /직캠|페이스캠|fancam|face\s?cam/iu.test(full)
    ? full.match(/(?:^|\s)(?:'(.+?)'|‘(.+?)’|"([^"]+)"|“([^”]+)”|「([^」]+)」)(?=[\s(]|$)/u)?.slice(1).find(Boolean)?.trim()
    : undefined;
  if (fancamSong) return fancamSong;
  const short = full
    .replace(/^\d{6,8}\s+/, "")
    .replace(/^['‘"“][^'’"”]+['’"”]\s+/u, "")
    .replace(/\s*(?:[[【|｜│#⭐@]|\sl\s).*$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  return short || full;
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
