import { featuredMusic } from "./featured-caption";
import { hasHangul, romanMatchKey } from "./korean-romanize";

type CatalogRow = {
  wrapperType?: string; kind?: string; artistId?: number; artistName?: string;
  collectionId?: number; collectionName?: string; artworkUrl100?: string; releaseDate?: string;
  trackCount?: number; trackId?: number; trackName?: string; discNumber?: number; trackNumber?: number;
};

async function catalog(path: "search" | "lookup", params: Record<string, string>, country = "KR"): Promise<CatalogRow[]> {
  const query = new URLSearchParams({ country, lang: "ko_kr", ...params });
  const response = await fetch(`https://itunes.apple.com/${path}?${query}`, {
    next: { revalidate: 86400 }, signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error("catalog unavailable");
  const data = await response.json();
  if (!Array.isArray(data.results)) throw new Error("invalid catalog response");
  return data.results;
}

export async function findArtists(name: string) {
  const rows = await catalog("search", { term: name, entity: "musicArtist", limit: "12" });
  return rows.flatMap(row => row.artistId && row.artistName ? [{ id: row.artistId, name: row.artistName }] : []);
}

export async function artistAlbums(id: number) {
  const rows = await catalog("lookup", { id: String(id), entity: "album", limit: "200" });
  return rows.flatMap(row => {
    if (row.wrapperType !== "collection" || !row.collectionId || !row.collectionName) return [];
    return [{ id: row.collectionId, name: row.collectionName, date: row.releaseDate?.slice(0, 10) || "",
      cover: albumCover(row.artworkUrl100), count: row.trackCount ?? 0 }];
  }).sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

function albumCover(value?: string): string | undefined {
  if (typeof value !== "string" || !/^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/[^?#]+$/.test(value)) return;
  return value.replace(/100x100bb(?=\.)/, "300x300bb");
}

export async function albumTracks(id: number, count: number) {
  const getTracks = async (country: string) => {
    const rows = await catalog("lookup", { id: String(id), entity: "song", limit: "200" }, country);
    return rows.flatMap(row => row.collectionId === id && row.kind === "song" && row.trackId && row.trackName
      ? [{ id: row.trackId, name: row.trackName, disc: row.discNumber ?? 1, number: row.trackNumber ?? 0 }] : []);
  };
  let tracks = await getTracks("KR");
  // 한국 스토어에서는 앨범 정보만 반환하는 음반이 있다. 같은 발매 ID의 트랙만 보완한다.
  if (!tracks.length || tracks.length < count) {
    try {
      const other = await getTracks("US");
      const occupied = new Set(tracks.map(t => `${t.disc}-${t.number}`));
      tracks = tracks.concat(other.filter(t => !occupied.has(`${t.disc}-${t.number}`)));
    } catch (error) { if (!tracks.length) throw error; }
  }
  return tracks.sort((a, b) => a.disc - b.disc || a.number - b.number);
}

export function nameKey(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

export async function loadDiscography(search: string, artistId?: string | string[], albumId?: string | string[]) {
  const artists = await findArtists(search);
  const exact = artists.filter(a => nameKey(a.name) === nameKey(search));
  const selected = artists.find(a => String(a.id) === artistId);
  const artist = selected ?? (!artistId && (exact.length === 1 ? exact[0] : artists.length === 1 ? artists[0] : undefined));
  if (!artist) return { view: "artists", artists } as const;
  const releases = await artistAlbums(artist.id);
  const album = releases.find(a => String(a.id) === albumId);
  if (!album) return { view: "albums", artist, releases } as const;
  const tracks = await albumTracks(album.id, album.count);
  return { view: "tracks", artist, album, tracks } as const;
}

const VARIANT_RE = /(?:\b(?:ver\.?|version|remix|mix|inst\.?|instrumental|slowed|sped\s*up|reverb|acoustic|unplugged|a\s*cappella|acapella|demo|edit|extended|karaoke|mr|japanese|english|korean|eng|jpn|remaster(?:ed)?)\b|리믹스|버전|인스트|반주|어쿠스틱|리마스터)/iu;
const CREDIT_RE = /^(?:feat|ft|narr|prod|with)\.?\s+\S/iu;
const NON_SUBTITLE_RE = /^(?:live|solo|audio|video|mv|m\/v|official|official video|official mv|4k|8k|hd|fancam|facecam|직캠|페이스캠)$/iu;
const STAGE_PAREN_TAG_RE = /(?:\bfancam\b|\bfacecam\b|\bcam\b|\bmnet\b|\bkbs\b|\bsbs\b|\bmbc\b|\bjtbc\b|\bep\.?\s*\d+\b|\b[48]k\b|\bhdr?\b|\bstage\b|\bperformance\b|\bdirect\b|직캠|페이스캠|입덕직캠|풀캠|안무|방송|라이브|세로|가로|@\S+|\b\d{2,4}[.\-]?\d{2}[.\-]?\d{2}\b)/iu;
const TRAILING_STAGE_KEYWORDS_RE = /(?:\s+(?:official\s+(?:m\/?v|music\s+video|video|audio|clip|stage)|music\s+video|m\/?v|live\s+(?:clip|performance|stage)|fancam|facecam|choreography|dance\s+practice|[48]k(?:\s+hdr?)?|hdr?|ep\.?\s*\d+|mcountdown|inkigayo|music\s+bank|뮤직비디오|뮤비|안무\s*영상|안무\s*연습|입덕\s*직캠|페이스캠|풀캠|직캠|라이브\s*클립|라이브|무대|방송|가로|세로|\d{2,4}[.\-]\d{2}[.\-]\d{2}|\d{6,8}))+\s*$/iu;
const STAGE_CONTEXT_RE = /뮤직비디오|직캠|페이스캠|입덕직캠|풀캠|페스티벌|콘서트|음악중심|인기가요|뮤직뱅크|엠카운트다운|엠카|라이브|\b(?:m\/?v|fancam|face\s?cam|inkigayo|mcountdown|music\s*bank|concert|festival|performance|music\s+video|live\s+clip|official\s+(?:mv|video|audio)|stage)\b/iu;

function hasVariantMarker(text: string): boolean {
  for (const match of text.matchAll(/\(([^()]*)\)|\[([^\[\]]*)\]/g)) {
    const inner = match[1] ?? match[2] ?? "";
    if (VARIANT_RE.test(inner)) return true;
  }
  return /\b(?:remix|instrumental|inst\.?|ver\.?)\s*$/iu.test(text);
}

function compactKey(text: string): string {
  return nameKey(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

function addUnique(list: string[], value: string) {
  const clean = value.trim();
  if (clean && !list.includes(clean)) list.push(clean);
}

function songKeys(title: string): string[] {
  const key = nameKey(title);
  if (!key) return [];
  if (hasVariantMarker(key)) return [key];

  const keys = [key];
  const trailing = key.match(/^(.+?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\])$/u);
  if (trailing) {
    const main = trailing[1].trim();
    const sub = (trailing[2] ?? trailing[3] ?? "").trim();
    addUnique(keys, main);
    if (sub.length >= 2 && !CREDIT_RE.test(sub) && !NON_SUBTITLE_RE.test(sub)) {
      addUnique(keys, sub);
    }
  }
  return keys;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingNoise(text: string): string {
  let cur = text.trim();
  while (true) {
    const next = cur
      .replace(/^(?:\[[^\]]{1,40}\]|\((?:[48]k|hd|직캠|fancam|mv|official|mnet|kbs|sbs|mbc)\))\s*/iu, "")
      .replace(/^(?:\d{6,8}|\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})\s+/u, "")
      .trim();
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

function stripArtistPrefix(text: string, artistNames: readonly string[]): string {
  const normalizedArtists = [...new Set(artistNames.map(a => a.trim()).filter(a => a.length >= 2))]
    .sort((a, b) => b.length - a.length);
  for (const artist of normalizedArtists) {
    const pattern = new RegExp(`^${escapeRegex(artist)}(?:\\s*\\([^()]{1,40}\\))?\\s+`, "iu");
    if (pattern.test(text)) {
      return text.replace(pattern, "").trim();
    }
  }
  return text;
}

function cleanStageFragment(raw: string, artistNames: readonly string[] = []): string {
  let cur = raw.trim();
  // 구분자(|, #, @, ·, •, //) 뒤의 방송·채널·해시태그 메타정보 제거
  cur = cur.split(/\s*(?:[|｜ㅣ#@•]|\/\/|\s·\s)\s*/u)[0].trim();

  for (let i = 0; i < 4; i++) {
    const prev = cur;
    cur = cur.replace(TRAILING_STAGE_KEYWORDS_RE, "").trim();
    const paren = cur.match(/^(.+?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\])$/u);
    if (paren) {
      const inner = (paren[2] ?? paren[3] ?? "").trim();
      const isArtistBracket = artistNames.some(a => nameKey(a) && nameKey(inner).includes(nameKey(a)));
      if (!VARIANT_RE.test(inner) && (STAGE_PAREN_TAG_RE.test(inner) || isArtistBracket)) {
        cur = paren[1].trim();
      }
    }
    if (cur === prev) break;
  }
  return cur;
}

function extractStageSongCandidates(rawTitle: string, artistNames: readonly string[] = []): string[] {
  const title = stripLeadingNoise(
    rawTitle.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"'),
  );
  if (!title) return [];

  const candidates: string[] = [];

  // 1. 무대/방송/직캠 문맥 속 단일 따옴표/큰따옴표 제목 추출 (복수 곡 따옴표 표기는 제외)
  const quotes = [...title.matchAll(/(?:^|\s)(?:'([^']{2,100})'|"([^"]{2,100})")(?=\s|$)/gu)];
  if (quotes.length === 1 && STAGE_CONTEXT_RE.test(title)) {
    const inner = (quotes[0][1] ?? quotes[0][2] ?? "").trim();
    addUnique(candidates, inner);
  }

  // 2. "가수 - 곡명 ..." 패턴 (가장 흔한 음악방송/공연 유튜브 제목)
  const dashSplit = title.match(/^.+?(?:\s+[–—-]\s+|\)\s*-\s*)(.+)$/u);
  if (dashSplit?.[1]) {
    const rhs = dashSplit[1].trim();
    addUnique(candidates, cleanStageFragment(rhs, artistNames));
    const subDash = rhs.split(/\s+[–—-]\s+/u)[0]?.trim();
    if (subDash && subDash !== rhs) {
      addUnique(candidates, cleanStageFragment(subDash, artistNames));
    }
  }

  // 3. 대시 없이 가수 이름으로 시작하는 직캠/무대 제목 ("250703 아일릿 빌려온 고양이 직캠")
  if (artistNames.length) {
    const withoutArtist = stripArtistPrefix(title, artistNames);
    if (withoutArtist && withoutArtist !== title) {
      addUnique(candidates, cleanStageFragment(withoutArtist, artistNames));
    }
  }

  // 4. 가수 표기 없이 뒤에 직캠/라이브/날짜 등 꼬리만 붙은 제목
  const cleanedWhole = cleanStageFragment(title, artistNames);
  if (cleanedWhole && cleanedWhole !== title) {
    addUnique(candidates, cleanedWhole);
  }

  return candidates;
}

export function videoSongKeys(title: string, memo?: string | null, artistNames: readonly string[] = []): string[] {
  const normalizedTitle = title.replace(/[‘’]/g, "'");
  const music = featuredMusic(normalizedTitle, memo);
  if (music.song) return songKeys(music.song);

  const keys: string[] = [];
  for (const k of songKeys(title)) addUnique(keys, k);
  for (const candidate of extractStageSongCandidates(normalizedTitle, artistNames)) {
    for (const k of songKeys(candidate)) addUnique(keys, k);
  }
  return keys;
}

/** 챕터 제목("01. 곡명", "1) 곡명" 등)에서 앞 번호를 걷어 내고 곡명 키를 추출한다. */
export function chapterSongKeys(label: string, artistNames: readonly string[] = []): string[] {
  const cleaned = label
    .trim()
    .replace(/^(?:\[\s*\d{1,2}\s*\]|\d{1,2}\s*[.)]\s*|#\d{1,2}\s+|\d{1,2}\s+[-–—]\s+)/, "")
    .trim();
  return videoSongKeys(cleaned || label, null, artistNames);
}

export function trackMatches(track: string, keys: readonly string[]): boolean {
  const tKeys = songKeys(track);
  const trackIsVariant = hasVariantMarker(nameKey(track));

  for (const tk of tKeys) {
    for (const vk of keys) {
      // 원곡과 리믹스/인스트/타언어 버전은 서로 연결하지 않는다
      if (trackIsVariant !== hasVariantMarker(vk)) continue;
      if (tk === vk) return true;

      const tCompact = compactKey(tk);
      const vCompact = compactKey(vk);
      if (tCompact.length >= 2 && tCompact === vCompact) return true;

      // 한쪽은 한글, 반대쪽은 영문/로마자일 때만 음차 비교를 수행해 우연한 오매칭을 막는다
      const tkHangul = hasHangul(tk);
      const vkHangul = hasHangul(vk);
      if (tkHangul !== vkHangul) {
        const latinSide = tkHangul ? vk : tk;
        if (/[a-z]/i.test(latinSide)) {
          const rTrack = romanMatchKey(tk);
          const rVideo = romanMatchKey(vk);
          if (rTrack.length >= 4 && rTrack === rVideo) return true;
        }
      }
    }
  }
  return false;
}
