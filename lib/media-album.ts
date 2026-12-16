import { nameKey, trackMatches, videoSongKeys } from "@/lib/artist-discography";
import { romanMatchKey } from "@/lib/korean-romanize";

export interface MediaAlbumInfo {
  albumName: string;
  artistName: string;
  trackName: string;
  releaseDate: string;
  trackNumber: number | null;
  trackCount: number | null;
  coverUrl: string | null;
  appleMusicUrl: string | null;
}

interface ItunesSongRow {
  wrapperType?: string;
  kind?: string;
  artistName?: string;
  collectionName?: string;
  trackName?: string;
  releaseDate?: string;
  trackNumber?: number;
  trackCount?: number;
  artworkUrl100?: string;
  collectionViewUrl?: string;
  trackViewUrl?: string;
}

interface CacheEntry {
  expiresAt: number;
  value: MediaAlbumInfo | null;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NULL_CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;

const globalAlbumCache = globalThis as unknown as {
  __mediaAlbumCache?: Map<string, CacheEntry>;
};

function getCache(): Map<string, CacheEntry> {
  if (!globalAlbumCache.__mediaAlbumCache) {
    globalAlbumCache.__mediaAlbumCache = new Map();
  }
  return globalAlbumCache.__mediaAlbumCache;
}

function setCached(key: string, value: MediaAlbumInfo | null) {
  const cache = getCache();
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { expiresAt: Date.now() + (value ? CACHE_TTL_MS : NULL_CACHE_TTL_MS), value });
}

function compact(value: string): string {
  return nameKey(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function splitArtistAliases(artistName?: string | null): string[] {
  if (!artistName) return [];
  const raw = artistName.normalize("NFKC").trim();
  if (!raw) return [];
  const list: string[] = [];
  const push = (v: string) => {
    const clean = v.trim();
    if (clean.length >= 2 && !list.includes(clean)) list.push(clean);
  };
  push(raw);
  for (const part of raw.split(/\s*[,&/]\s*/)) {
    const base = part.replace(/\([^)]*\)/g, "").trim();
    push(base);
    const words = base.split(/\s+/).filter(Boolean);
    if (words.length === 2 && /^[가-힣]+$/.test(words[0]) && /^[가-힣]+$/.test(words[1])) {
      push(words[0]);
    }
    for (const match of part.matchAll(/\(([^)]+)\)/g)) {
      push(match[1]);
    }
  }
  return list;
}

const BROADCAST_TAG_RE = /(?:\[[^\]]*(?:뮤직뱅크|music\s*bank|인기가요|inkigayo|쇼!\s*음악중심|음악중심|music\s*core|엠카운트다운|엠카|m\s*countdown|열린\s*음악회|open\s*concert|특집|직캠|fancam|facecam|[48]k|hd)[^\]]*\]|\s+(?:sbs|kbs|mbc|mnet|jtbc)\s*\d{6,8}(?:\s*방송)?|\s+\d{6,8}\s*방송)/giu;
const LEADING_BRACKET_RE = /^(?:\[[^\]]{1,40}\]|\((?:[48]k|hd|직캠|fancam|mv|official)\))\s*/iu;
const LEADING_DATE_RE = /^(?:\d{6,8}|\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})\s+/u;
const LIVE_EVENT_TAIL_RE = /\s+(?:live\s+(?:at|in|on|from|@)|performed\s+at)\s+.+$/iu;
const TRAILING_NOISE_RE = /\s*(?:\[[^\]]+\]|\((?:official|mv|m\/v|live|직캠|fancam|[48]k)\)|\b(?:official\s*(?:mv|m\/v|video|audio)|m\/?v|fancam|facecam|[48]k|hd|직캠|페이스캠|라이브|방송)\b)\s*$/iu;

/** 방송 채널명, 해시태그, 날짜, 직캠/공연 꼬리표 등 검색 잡음을 제거한다. */
function cleanBroadcastTail(raw: string): string {
  let cur = raw
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .split(/\s*(?:[|｜ㅣ\u1175#@•]|\/\/|\s·\s)\s*/u)[0]
    ?.trim() ?? "";

  for (let i = 0; i < 4; i++) {
    const prev = cur;
    cur = cur
      .replace(LEADING_BRACKET_RE, "")
      .replace(LEADING_DATE_RE, "")
      .replace(LIVE_EVENT_TAIL_RE, "")
      .replace(BROADCAST_TAG_RE, "")
      .replace(TRAILING_NOISE_RE, "")
      .replace(/\s*\[[^\]]*$/u, "")
      .trim();
    if (cur === prev) break;
  }
  return cur;
}

function hasNoisyMeta(text: string): boolean {
  return /[|｜ㅣ#]|방송|\b(?:sbs|kbs|mbc|mnet|musiccore|music\s*bank|ep\.?\s*\d+)\b/iu.test(text);
}

/** 괄호로 병기된 그룹명/한글명/영문명 및 인물명 일치 정도를 점수화한다. */
function artistSideScore(side: string, aliases: string[]): number {
  const sideCompact = compact(side);
  if (!sideCompact) return 0;
  let score = 0;
  if (aliases.some(a => {
    const ak = compact(a);
    if (ak.length >= 2 && (sideCompact.includes(ak) || ak.includes(sideCompact))) return true;
    const ar = romanMatchKey(a);
    const sr = romanMatchKey(side);
    return ar.length >= 3 && sr.length >= 3 && (sr === ar || sr.includes(ar));
  })) {
    score += 100;
  }
  const paren = side.trim().match(/^(.+?)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/u);
  if (paren) {
    const outer = paren[1];
    const inner = paren[2];
    const bilingual = (/[가-힣]/.test(outer) && /[a-zA-Z]/.test(inner)) || (/[a-zA-Z]/.test(outer) && /[가-힣]/.test(inner));
    score += bilingual ? 80 : 25;
  }
  if (/^[A-Z0-9][A-Z0-9\s.&!'-]{1,30}$/.test(side.trim())) score += 10;
  return score;
}

function extractSingleQuotedSong(text: string): { before: string; song: string; after: string } | null {
  const matches = [...text.matchAll(/(?:^|\s)(?:'((?:[^']|(?<=\p{L})'(?=\p{L})){1,60})'|"([^"]{1,60})"|「([^」]{1,60})」|『([^』]{1,60})』|《([^》]{1,60})》|〈([^〉]{1,60})〉)(?=\s|$|[.,!?])/gu)];
  if (matches.length !== 1) return null;
  const m = matches[0];
  const song = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? "").trim();
  if (!song) return null;
  const before = text.slice(0, m.index ?? 0).trim();
  const after = text.slice((m.index ?? 0) + m[0].length).trim();
  return { before, song, after };
}

function pickArtistSide(lhs: string, rhs: string, aliases: string[]): { side: "lhs" | "rhs" | null; lhsScore: number; rhsScore: number } {
  const lhsScore = artistSideScore(lhs, aliases);
  const rhsScore = artistSideScore(rhs, aliases);
  if (lhsScore > rhsScore) return { side: "lhs", lhsScore, rhsScore };
  if (rhsScore > lhsScore) return { side: "rhs", lhsScore, rhsScore };
  if (lhsScore === rhsScore && lhsScore > 0 && !lhs.includes(" ") && rhs.includes(" ")) {
    return { side: "lhs", lhsScore, rhsScore };
  }
  return { side: rhsScore > 0 ? "rhs" : null, lhsScore, rhsScore };
}

function splitByMusicEmoji(text: string): { before: string; after: string } | null {
  const emojis = [...text.matchAll(/[🎧🎵🎶🎤]/gu)];
  if (emojis.length !== 1) return null;
  const idx = emojis[0].index ?? -1;
  if (idx <= 0) return null;
  const before = text.slice(0, idx).trim();
  const after = text.slice(idx + emojis[0][0].length).trim();
  return before && after ? { before, after } : null;
}

/** 대시(` - `), 따옴표, 또는 음악 이모지 앞쪽에서 아티스트 토큰을 추출한다. */
function extractTitleArtistInfo(title: string, artistName?: string | null): {
  primaryQueryArtist: string | null;
  tokens: string[];
} {
  const aliases = splitArtistAliases(artistName);
  const cleaned = cleanBroadcastTail(title);
  const dash = cleaned.match(/^(.+?)\s+[–—-]\s+(.+)$/u);
  const quoted = !dash ? extractSingleQuotedSong(cleaned) : null;
  const emojiSplit = !dash && !quoted ? splitByMusicEmoji(cleaned) : null;
  const tokens: string[] = [];
  const pushToken = (v: string) => {
    const t = v.trim();
    if (t.length >= 2 && !tokens.includes(t)) tokens.push(t);
  };
  let primaryQueryArtist: string | null = null;

  let artistSide: string | null = null;
  if (dash) {
    const lhs = dash[1].trim();
    const rhs = dash[2].trim();
    const { side } = pickArtistSide(lhs, rhs, aliases);
    artistSide = side === "lhs" ? lhs : side === "rhs" ? rhs : null;
  } else if (quoted && quoted.before.length >= 2) {
    artistSide = quoted.before;
  } else if (emojiSplit) {
    artistSide = emojiSplit.before;
  }

  if (artistSide) {
    let base = artistSide;
    while (/\([^()]*\)/.test(base)) {
      base = base.replace(/\([^()]*\)/g, "");
    }
    base = base.trim();
    primaryQueryArtist = base || artistSide;
    pushToken(artistSide);
    pushToken(base);

    // "하츠투하츠 이안" / "아일릿 원희" / "레드벨벳 슬기"처럼 멤버명이 끝에 붙은 경우 앞의 그룹명을 분리
    for (const alias of aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const memberSuffix = base.match(new RegExp(`^(.+?)\\s+${escaped}$`, "iu"));
      if (memberSuffix?.[1] && memberSuffix[1].trim().length >= 2) {
        const groupName = memberSuffix[1].trim();
        pushToken(groupName);
        primaryQueryArtist = groupName;
        break;
      }
    }

    // "라잇썸 나영 LIGHTSUM NAYOUNG"처럼 한글 뒤에 영문 그룹+멤버가 병기된 경우 영문 그룹명 추출
    const trailingLatin = base.match(/([A-Za-z0-9][A-Za-z0-9.&!'-]*(?:\s+[A-Za-z0-9][A-Za-z0-9.&!'-]*)*)\s*$/);
    if (trailingLatin?.[1]) {
      const latinWords = trailingLatin[1].trim().split(/\s+/).filter(Boolean);
      if (latinWords.length >= 2) {
        const lastWord = latinWords[latinWords.length - 1];
        const matchesMember = aliases.some(a => romanMatchKey(a) && romanMatchKey(a) === romanMatchKey(lastWord));
        const engGroup = (matchesMember ? latinWords.slice(0, -1) : [latinWords[0]]).join(" ").trim();
        if (engGroup.length >= 2) {
          pushToken(engGroup);
          primaryQueryArtist = engGroup;
        }
      } else if (latinWords[0].length >= 2 && /[가-힣]/.test(base)) {
        pushToken(latinWords[0]);
        primaryQueryArtist = latinWords[0];
      }
    }

    for (const m of artistSide.matchAll(/\(([^()]+)\)/g)) {
      const inner = m[1].trim();
      const innerBase = inner.replace(/\([^)]*\)/g, "").trim();
      pushToken(inner);
      pushToken(innerBase);
      if (/^[A-Za-z0-9][A-Za-z0-9\s.&!'-]{1,30}$/.test(innerBase)) {
        primaryQueryArtist = innerBase;
      }
    }
    // 괄호 안의 또 다른 괄호("채령(ITZY)") 추출
    const nested = artistSide.match(/\(([^()]+)\)/g);
    if (nested) {
      for (const n of nested) {
        pushToken(n.slice(1, -1));
      }
    }
  }

  // 따옴표 곡명 뒤 영문 직캠 괄호("(Hearts2Hearts IAN FaceCam)", "(Red Velvet SEULGI FanCam)")에서 그룹명 추출
  if (quoted?.after) {
    for (const m of quoted.after.matchAll(/\(([^()]{2,60})\)/g)) {
      const inner = m[1].trim();
      if (!/\b(?:facecam|fancam|focus|cam)\b|직캠|페이스캠/iu.test(inner)) continue;
      const cleanedCam = inner.replace(/\s*(?:\b(?:facecam|fancam|focus|cam)\b|직캠|페이스캠)\s*$/iu, "").trim();
      const words = cleanedCam.split(/\s+/).filter(Boolean);
      if (words.length >= 2) {
        const lastWord = words[words.length - 1];
        const matchesMember = aliases.some(a => romanMatchKey(a) && romanMatchKey(a) === romanMatchKey(lastWord));
        const engGroup = (matchesMember ? words.slice(0, -1) : [words[0]]).join(" ").trim();
        if (engGroup.length >= 2) {
          pushToken(engGroup);
          if (/^[A-Za-z0-9][A-Za-z0-9\s.&!'-]{1,30}$/.test(engGroup)) {
            primaryQueryArtist = engGroup;
          }
        }
      }
    }
  }

  for (const a of aliases) pushToken(a);
  return { primaryQueryArtist, tokens };
}

const CREDIT_PAREN_RE = /\s*(?:\((?:feat|ft|narr|prod|with)\.?\s+[^()]+\)|\[(?:feat|ft|narr|prod|with)\.?\s+[^\]]+\])/giu;

function stripCreditParens(value: string): string {
  return value.replace(CREDIT_PAREN_RE, "").trim();
}

function extractFeaturedCredits(text: string): string[] {
  const credits: string[] = [];
  for (const m of text.matchAll(/(?:\(|\[\s*)(?:feat|ft|narr|prod|with)\.?\s+([^()[\]]+)(?:\)|\])/giu)) {
    for (const part of m[1].split(/\s*[,&/]\s*/)) {
      const clean = part.trim();
      if (clean.length >= 2 && !credits.includes(clean)) credits.push(clean);
    }
  }
  return credits;
}

const NON_SONG_MEDLEY_PART_RE = /^(?:intro|outro|interlude|dance\s*break|opening|ending)$/i;

/**
 * 영상 제목·메모·인물 이름에서 검색 가능한 곡명 후보를 우선순위 순으로 추출한다.
 */
export function extractSongQueryCandidates(
  title: string,
  memo?: string | null,
  artistName?: string | null,
): string[] {
  const aliases = splitArtistAliases(artistName);
  const { tokens: artistTokens } = extractTitleArtistInfo(title, artistName);
  const aliasKeys = new Set([...aliases, ...artistTokens].map(compact).filter(Boolean));
  const candidates: string[] = [];
  const add = (value: string) => {
    const clean = value.trim();
    if (!clean || clean.length > 100 || /^\d+$/.test(clean)) return;
    if (aliasKeys.has(compact(clean))) return;
    if (!candidates.some(existing => nameKey(existing) === nameKey(clean))) {
      candidates.push(clean);
    }
  };
  const addWithCreditStripped = (value: string) => {
    const parts = value.includes("+")
      ? value.split(/\s*\+\s*/).map(p => p.trim()).filter(p => p && !NON_SONG_MEDLEY_PART_RE.test(p))
      : [value];
    for (const part of parts) {
      const stripped = stripCreditParens(part);
      if (stripped) add(stripped);
      add(part);
    }
    if (parts.length > 1) add(value);
  };

  const cleaned = cleanBroadcastTail(title);
  const dash = cleaned.match(/^(.+?)\s+[–—-]\s+(.+)$/u);
  const quoted = !dash ? extractSingleQuotedSong(cleaned) : null;
  const emojiSplit = !dash && !quoted ? splitByMusicEmoji(cleaned) : null;
  if (quoted) {
    addWithCreditStripped(quoted.song);
  } else if (emojiSplit) {
    addWithCreditStripped(emojiSplit.after);
  }
  if (dash) {
    const lhs = cleanBroadcastTail(dash[1]);
    const rhs = cleanBroadcastTail(dash[2]);
    const { side } = pickArtistSide(lhs, rhs, aliases);

    if (side === "lhs") {
      addWithCreditStripped(rhs);
      addWithCreditStripped(lhs);
    } else if (side === "rhs") {
      addWithCreditStripped(lhs);
      addWithCreditStripped(rhs);
    } else {
      addWithCreditStripped(rhs);
      addWithCreditStripped(lhs);
    }
  } else if (cleaned) {
    for (const alias of aliases.filter(a => a.length >= 2).sort((a, b) => b.length - a.length)) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const prefixMatch = cleaned.match(new RegExp(`^${escaped}(?:\\s*\\([^()]{1,40}\\))?\\s+(.+)$`, "iu"));
      if (prefixMatch?.[1]) {
        addWithCreditStripped(prefixMatch[1]);
        break;
      }
    }
    addWithCreditStripped(cleaned);
  }

  // "가수 (영문)ㅣ곡명ㅣ행사" 형식 지원
  const pipeParts = title.normalize("NFKC").split(/\s*[|｜ㅣ\u1175]\s*/u).map(p => p.trim()).filter(Boolean);
  if (pipeParts.length >= 2 && artistSideScore(cleanBroadcastTail(pipeParts[0]), aliases) >= 50) {
    const second = cleanBroadcastTail(pipeParts[1]);
    if (second) addWithCreditStripped(second);
  }

  for (const key of videoSongKeys(cleaned || title, memo, [...aliases, ...artistTokens])) {
    if (!hasNoisyMeta(key)) add(key);
  }
  return candidates;
}

function artistMatchesRow(rowArtist: string, aliases: string[]): boolean {
  if (!aliases.length) return true;
  if (/various artists/i.test(rowArtist)) return false;
  const rowKey = compact(rowArtist);
  if (!rowKey) return false;
  const rowRoman = romanMatchKey(rowArtist);
  for (const alias of aliases) {
    const ak = compact(alias);
    if (!ak) continue;
    if (rowKey === ak || rowKey.includes(ak) || ak.includes(rowKey)) return true;
    const aRoman = romanMatchKey(alias);
    if (aRoman.length >= 3 && rowRoman.length >= 3 && (rowRoman === aRoman || rowRoman.includes(aRoman) || aRoman.includes(rowRoman))) {
      return true;
    }
  }
  return false;
}

function safeCoverUrl(url?: string): string | null {
  if (typeof url !== "string") return null;
  if (!/^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/[^?#]+$/.test(url)) return null;
  return url.replace(/100x100bb(?=\.)/, "300x300bb");
}

function safeAppleUrl(url?: string): string | null {
  if (typeof url !== "string") return null;
  return url.startsWith("https://music.apple.com/") ? url : null;
}

async function searchItunesSongs(term: string, country: "KR" | "US"): Promise<ItunesSongRow[]> {
  const params: Record<string, string> = {
    term,
    country,
    media: "music",
    entity: "song",
    limit: "15",
  };
  if (country === "KR") params.lang = "ko_kr";
  const query = new URLSearchParams(params);
  const response = await fetch(`https://itunes.apple.com/search?${query}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => null) as { results?: ItunesSongRow[] } | null;
  return Array.isArray(data?.results) ? data.results : [];
}

const VARIANT_PENALTY_RE = /\b(?:live(?:\s+version)?|remix|remixes|sped\s*up|slowed|reverb|inst\.?|instrumental|karaoke|english\s+ver\.?|japanese\s+ver\.?)\b/i;

function pickBestMatch(
  rows: ItunesSongRow[],
  candidateKeys: string[],
  aliases: string[],
  allowHangulFallback = false,
): MediaAlbumInfo | null {
  let matched = rows.filter(row => {
    if (!row.trackName || !row.collectionName || !row.artistName) return false;
    if (!trackMatches(row.trackName, candidateKeys)) return false;
    return artistMatchesRow(row.artistName, aliases);
  });

  if (!matched.length && allowHangulFallback && aliases.length > 0) {
    matched = rows.filter(row => {
      if (!row.trackName || !row.collectionName || !row.artistName) return false;
      if (!artistMatchesRow(row.artistName, aliases)) return false;
      if (VARIANT_PENALTY_RE.test(row.trackName) || VARIANT_PENALTY_RE.test(row.collectionName)) return false;
      return true;
    });
  }
  if (!matched.length) return null;

  const score = (row: ItunesSongRow) => {
    let points = 0;
    const artist = row.artistName ?? "";
    const album = row.collectionName ?? "";
    const track = row.trackName ?? "";
    if (!/various artists/i.test(artist)) points += 40;
    if (!/\b(?:best|greatest\s+hits|compilation|anthology|ost)\b/i.test(album)) points += 15;
    if (!VARIANT_PENALTY_RE.test(track) && !VARIANT_PENALTY_RE.test(album)) points += 25;
    if (candidateKeys.some(k => nameKey(track) === nameKey(k))) points += 20;
    if (safeCoverUrl(row.artworkUrl100)) points += 5;
    return points;
  };

  matched.sort((a, b) => {
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    const da = a.releaseDate ?? "9999";
    const db = b.releaseDate ?? "9999";
    return da.localeCompare(db);
  });

  const best = matched[0];
  return {
    albumName: best.collectionName!,
    artistName: best.artistName!,
    trackName: best.trackName!,
    releaseDate: best.releaseDate?.slice(0, 10) ?? "",
    trackNumber: typeof best.trackNumber === "number" && best.trackNumber > 0 ? best.trackNumber : null,
    trackCount: typeof best.trackCount === "number" && best.trackCount > 0 ? best.trackCount : null,
    coverUrl: safeCoverUrl(best.artworkUrl100),
    appleMusicUrl: safeAppleUrl(best.collectionViewUrl) ?? safeAppleUrl(best.trackViewUrl),
  };
}

const globalArtistCache = globalThis as unknown as {
  __mediaAlbumArtistCache?: Map<string, { expiresAt: number; names: string[] }>;
};

export async function resolveCatalogArtistNames(artistName: string): Promise<string[]> {
  const key = compact(artistName);
  if (!key) return [];
  const cache = (globalArtistCache.__mediaAlbumArtistCache ??= new Map());
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.names;
  try {
    const query = new URLSearchParams({ term: artistName, country: "KR", lang: "ko_kr", entity: "musicArtist", limit: "3" });
    const res = await fetch(`https://itunes.apple.com/search?${query}`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null) as { results?: { artistName?: string }[] } | null;
    const names = (data?.results ?? [])
      .map(r => r.artistName?.trim() ?? "")
      .filter((n, idx, arr) => n.length >= 2 && arr.indexOf(n) === idx);
    if (cache.size >= 128) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, names });
    return names;
  } catch {
    return [];
  }
}

/**
 * 영상 제목·메모·인물 정보로 iTunes 카탈로그에서 해당 곡의 소속 앨범 정보를 찾는다.
 */
export async function lookupVideoAlbum(input: {
  title: string;
  memo?: string | null;
  artistName?: string | null;
}): Promise<MediaAlbumInfo | null> {
  const candidates = extractSongQueryCandidates(input.title, input.memo, input.artistName);
  if (!candidates.length) return null;

  const { primaryQueryArtist, tokens } = extractTitleArtistInfo(input.title, input.artistName);
  const candidateKeys = candidates.map(nameKey);
  const cacheKey = `${compact(input.artistName ?? "")}\n${compact(primaryQueryArtist ?? "")}\n${candidateKeys[0]}`;
  const cached = getCache().get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const queryArtist = primaryQueryArtist || tokens[0] || "";
  const topCandidates = candidates.slice(0, 2);
  const seenRows: ItunesSongRow[] = [];

  try {
    for (const song of topCandidates) {
      const term = queryArtist ? `${song} ${queryArtist}` : song;
      const allowHangulFallback = Boolean(queryArtist) && /[가-힣]/.test(song) && song.length <= 30;
      for (const store of ["US", "KR"] as const) {
        const rows = await searchItunesSongs(term, store);
        if (seenRows.length < 15 && rows.length) seenRows.push(...rows);
        const match = pickBestMatch(rows, candidateKeys, tokens, allowHangulFallback);
        if (match) {
          setCached(cacheKey, match);
          return match;
        }
      }
    }

    // 피처링·내레이션 크레딧이 있는 곡("소연 ... (Narr. 기안84)")은 아티스트 + 크레딧으로 보조 조회
    if (queryArtist) {
      for (const credit of extractFeaturedCredits(input.title).slice(0, 1)) {
        const rows = await searchItunesSongs(`${queryArtist} ${credit}`, "US");
        const match = pickBestMatch(rows, candidateKeys, tokens, true);
        if (match) {
          setCached(cacheKey, match);
          return match;
        }
      }
    }

    // 한글 곡명이 영문 제목(예: 피아노 커버의 영문 제목)으로만 등록된 경우 1회 피벗 재검색
    if (queryArtist && topCandidates.some(s => /[가-힣]/.test(s))) {
      const pivotTrack = seenRows
        .map(r => stripCreditParens(r.trackName ?? "").replace(/\s*\([^)]*\)\s*$/g, "").trim())
        .find(name => name.length >= 3 && /[a-zA-Z]{3,}/.test(name) && !/[가-힣]/.test(name));
      if (pivotTrack) {
        const rows = await searchItunesSongs(`${pivotTrack} ${queryArtist}`, "US");
        const match = pickBestMatch(rows, [...candidateKeys, nameKey(pivotTrack)], tokens, false);
        if (match) {
          setCached(cacheKey, match);
          return match;
        }
      }
    }

    // 한글 인물명 ↔ 영문/숫자 iTunes 아티스트명(프로미스나인 → fromis_9, 에스파 → aespa 등) 자동 해석
    const hangulTargets = [
      input.artistName,
      ...tokens.filter(t => /[가-힣]/.test(t) && !t.includes(" ") && t !== input.artistName),
    ].filter((v): v is string => Boolean(v && /[가-힣]/.test(v))).slice(0, 2);
    for (const targetArtist of hangulTargets) {
      const resolved = await resolveCatalogArtistNames(targetArtist);
      if (resolved.length) {
        const expandedTokens = [...tokens, ...resolved.filter(n => !tokens.includes(n))];
        const allowHangulFallback = Boolean(queryArtist) && /[가-힣]/.test(topCandidates[0]) && topCandidates[0].length <= 30;
        const fromSeen = pickBestMatch(seenRows, candidateKeys, expandedTokens, allowHangulFallback);
        if (fromSeen) {
          setCached(cacheKey, fromSeen);
          return fromSeen;
        }
        const rows = await searchItunesSongs(`${topCandidates[0]} ${resolved[0]}`, "US");
        const match = pickBestMatch(rows, candidateKeys, expandedTokens, allowHangulFallback);
        if (match) {
          setCached(cacheKey, match);
          return match;
        }
      }
    }

    setCached(cacheKey, null);
    return null;
  } catch {
    return null;
  }
}
