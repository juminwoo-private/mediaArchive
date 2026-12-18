import { hasPerformanceTitle, possibleShows } from "./broadcast-stages";
import { featuredMusic } from "./featured-caption";
import { extractSongQueryCandidates } from "./media-album";
import { classify, koreanDay, musicShows, showIds, startOfDay, trackNames, type Candidate, type CollectionConfig, type ShowId } from "./person-collection-shared";

export type StageAppearance = { show: ShowId; song: string; date: string; mediaId?: string; sourceUrl?: string };
export type StageCell = StageAppearance & { status: "owned" | "missing" };
export type StageWeekRow = { monday: string; sunday: string; cells: Partial<Record<ShowId, StageCell[]>> };
export type StageShowSummary = {
  show: ShowId;
  owned: number;
  missing: number;
  queued: number;
  confirmed: number;
  rate: number | null;
};
export type StageCollectionSummary = {
  owned: number;
  missing: number;
  queued: number;
  confirmed: number;
  rate: number | null;
  byShow: StageShowSummary[];
};

const allPrograms = { shows: showIds, tracks: "" };
const datePattern = "(?:20\\d{2}[.\\-/년]\\s*\\d{1,2}[.\\-/월]\\s*\\d{1,2}(?:일)?|\\d{6}|20\\d{6})";
const labelledDate = new RegExp(`(?:방송일|방영일|air[ -]?date)\\s*[:：]?\\s*(${datePattern})(?!\\d)|(?<!\\d)(${datePattern})\\s*(?:방송|방영|broadcast)`, "giu");
const bracketedDate = new RegExp(`^[[(]?(${datePattern})(?:[)\\]]|\\s)|[[(](${datePattern})[)\\]]`, "gu");
const trailingDate = new RegExp(`(?:^|[\\s@),.])(${datePattern})\\s*$`, "gu");

export function validStageDate(date: string, today = koreanDay()) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(date) && date <= today
    && Number.isFinite(startOfDay(date)) && koreanDay(startOfDay(date)) === date;
}

function parseStageDate(value: string) {
  const groups = value.match(/\d+/g) ?? [];
  if (groups.length === 1) {
    const digits = groups[0].length === 6 ? `20${groups[0]}` : groups[0];
    groups.splice(0, 1, digits.slice(0, 4), digits.slice(4, 6), digits.slice(6));
  }
  const date = groups.map(group => group.padStart(2, "0")).join("-");
  return validStageDate(date) ? date : null;
}

export function stageDate(text: string, hasVerifiedProgram = false) {
  const source = text.normalize("NFKC");
  const explicit = [...source.matchAll(labelledDate)];
  const matches = explicit.length
    ? explicit
    : hasVerifiedProgram
      ? (() => {
          const bracketed = [...source.matchAll(bracketedDate)];
          return bracketed.length ? bracketed : [...source.matchAll(trailingDate)];
        })()
      : [];
  const dates = new Set(matches.map(match => parseStageDate(match[1] ?? match[2])).filter(Boolean));
  return dates.size === 1 ? [...dates][0] : null;
}

export function stageSong(value: unknown) {
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value.trim().replace(/\s+/g, " ").slice(0, 80) : "";
}
export const stageSongKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

const SONG_VARIANT_SUB_RE = /\b(?:remix|inst\.?|instrumental|ver\.?|version|live|acoustic|sped\s*up|slowed|reverb|feat\.?|ft\.?|narr\.?|prod\.?|cover|mv|m\/?v)\b|버전|리믹스|인스트|라이브/i;

function compactSongKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 한·영 병기("You’re Under Arrest (체포하겠어)") 및 구두점 차이를 통합하기 위한 비교 키 목록을 반환한다. */
export function stageSongVariants(value: string): string[] {
  const clean = stageSong(value).replace(/[‘’]/g, "'");
  if (!clean) return [];
  const keys: string[] = [];
  const push = (raw: string) => {
    const k1 = stageSongKey(raw);
    const k2 = compactSongKey(raw);
    if (k1.length >= 2 && !keys.includes(k1)) keys.push(k1);
    if (k2.length >= 2 && !keys.includes(k2)) keys.push(k2);
  };
  push(clean);

  const paren = clean.match(/^(.+?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\])$/u);
  if (paren) {
    const main = paren[1].trim();
    const sub = (paren[2] ?? paren[3] ?? "").trim();
    push(main);
    if (sub && !SONG_VARIANT_SUB_RE.test(sub)) {
      push(sub);
    }
  }
  return keys;
}

export function stageSongsMatch(a: string, b: string): boolean {
  const exact = stageSongKey(stageSong(a));
  if (/^[\p{L}\p{N}]$/u.test(exact) && exact === stageSongKey(stageSong(b))) return true;
  const ka = stageSongVariants(a);
  if (!ka.length) return false;
  const kb = new Set(stageSongVariants(b));
  return ka.some(k => kb.has(k));
}

export function pickPreferredStageSong(candidates: readonly string[]): string {
  const unique = [...new Set(candidates.map(c => stageSong(c)).filter(Boolean))];
  if (!unique.length) return "";
  return unique.sort((a, b) => {
    const aHasParen = /[()[\]]/.test(a) ? 1 : 0;
    const bHasParen = /[()[\]]/.test(b) ? 1 : 0;
    if (aHasParen !== bHasParen) return aHasParen - bHasParen;
    const aHasHangul = /[가-힣]/.test(a) ? 0 : 1;
    const bHasHangul = /[가-힣]/.test(b) ? 0 : 1;
    if (aHasHangul !== bHasHangul) return aHasHangul - bHasHangul;
    return a.length - b.length || a.localeCompare(b, "ko");
  })[0];
}

type StageDateRange = { from?: string; to?: string };

function inStageDateRange(date: string, range?: StageDateRange) {
  return (!range?.from || date >= range.from) && (!range?.to || date <= range.to);
}

export function stageSongSelection(
  appearances: StageAppearance[],
  otherSongs: string[],
  requested: string,
  range?: StageDateRange,
) {
  const groups: string[][] = [];
  for (const value of [...appearances.map(episode => episode.song), ...otherSongs, requested]) {
    const clean = stageSong(value);
    if (!clean) continue;
    const group = groups.find(members => members.some(existing => stageSongsMatch(existing, clean)));
    if (!group) groups.push([clean]);
    else if (!group.includes(clean)) group.push(clean);
  }

  const findGroup = (song: string) => groups.find(members => members.some(member => stageSongsMatch(member, song)));
  const options = groups.map(group => pickPreferredStageSong(group)).sort((a, b) => a.localeCompare(b, "ko"));
  const explicit = requested ? findGroup(requested) : undefined;
  const bestEpisode = appearances.filter(episode => inStageDateRange(episode.date, range))
    .sort((a, b) => Number(Boolean(b.mediaId)) - Number(Boolean(a.mediaId))
      || b.date.localeCompare(a.date) || a.song.localeCompare(b.song, "ko"))[0];
  const preferred = explicit ?? (bestEpisode ? findGroup(bestEpisode.song) : undefined);
  // A group's preferred label can be a different alias from the actual episode.
  const label = preferred ? pickPreferredStageSong(preferred) : "";
  const selected = explicit ? requested : bestEpisode?.song;
  const song = selected && !stageSongsMatch(label, selected) ? selected : label || options[0] || "";
  if (song && !options.includes(song)) options.push(song);
  return { options, song };
}

function namedStage(label: string) {
  const show = showIds.find(id => label.startsWith(`${musicShows[id]} · `));
  if (!show) return null;
  const song = stageSong(label.slice(musicShows[show].length + 3));
  return song ? { show, song } : null;
}

export function archivedStageMetadata(media: { title: string; memo: string | null }, personName?: string) {
  const title = media.title.normalize("NFKC");
  if (/\.zip(?:$|[^\p{L}\p{N}])|챌린지|모음집?|\b(?:challenge|compilation)\b/iu.test(title)) return { show: undefined, song: "" };
  const memo = media.memo ?? "";
  const collectionLabel = memo.match(/^음악방송 · (.+)$/m)?.[1];
  const stored = collectionLabel ? namedStage(collectionLabel) : null;
  const songTitle = media.title
    .replace(/^[‘'"“]?(?:최초|단독)\s*공개[’'"”]?\s+/u, "")
    .replace(/\s+[l|ㅣ]\s*Show\s*Champion\b.*$/iu, "");
  const music = featuredMusic(songTitle, memo);
  const shows = possibleShows(allPrograms, `${media.title} ${music.stage}`);
  const show = stored?.show ?? (shows.length === 1 ? shows[0] : undefined);
  let song = stored?.song ?? stageSong(music.song);
  if (!song && (show || hasPerformanceTitle(media.title))) {
    const fallback = extractSongQueryCandidates(songTitle, memo, personName)[0];
    song = stageSong(fallback);
  }
  const broadcast = show && shows.includes(show) && (stored || music.stage || hasPerformanceTitle(media.title)) ? show : undefined;
  return { show: broadcast, song };
}

export function archivedAppearance(media: { id: string; title: string; memo: string | null }, personName?: string): StageAppearance | null {
  const { show, song } = archivedStageMetadata(media, personName);
  if (!show || !song) return null;
  const date = stageDate(media.memo ?? "") ?? stageDate(media.title, true);
  return date ? { show, song, date, mediaId: media.id } : null;
}

export function collectedAppearance(candidate: Candidate, config: CollectionConfig, person: string): StageAppearance | null {
  if (typeof candidate.stage !== "string" || typeof candidate.title !== "string" || typeof candidate.stageFilter?.tracks !== "string"
    || !Array.isArray(candidate.stageFilter.shows) || candidate.format === "shorts" || candidate.override) return null;
  const label = namedStage(candidate.stage);
  if (!label || !candidate.stageFilter.shows.includes(label.show)
    || !trackNames(candidate.stageFilter.tracks).some(song => stageSongsMatch(song, label.song))
    || !possibleShows(allPrograms, candidate.title).includes(label.show)
    || !hasPerformanceTitle(candidate.title) || classify(config, candidate.title, "", person, true) !== "auto") return null;
  const date = stageDate(candidate.title, true);
  return date ? { ...label, date } : null;
}

export function guideEvidenceUrl(input: unknown) {
  if (typeof input !== "string" || input.length > 800) return null;
  try {
    const url = new URL(input);
    const sources = ["kbs.co.kr", "imbc.com", "mbc.co.kr", "sbs.co.kr", "mnet.com", "mnetplus.world", "arirang.com", "ebs.co.kr", "youtube.com", "youtu.be"];
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/" && !url.search) return null;
    return sources.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url.href : null;
  } catch {
    return null;
  }
}

const day = 86_400_000;
export function stageWeeks(appearances: StageAppearance[], song: string, range?: StageDateRange) {
  const episodes = new Map<string, StageCell>();
  const slotTitles = new Map<string, string[]>();
  for (const episode of appearances) {
    if (song && !stageSongsMatch(episode.song, song)) continue;
    if (!inStageDateRange(episode.date, range)) continue;
    const slot = `${episode.show}:${episode.date}`;
    let key = slot;
    if (!song) {
      const titles = slotTitles.get(slot) ?? [];
      const match = titles.find(title => stageSongsMatch(title, episode.song));
      if (!match) titles.push(episode.song);
      slotTitles.set(slot, titles);
      key = slot + ":" + (match ?? episode.song);
    }
    const previous = episodes.get(key);
    if (!previous || (!previous.mediaId && episode.mediaId)) {
      episodes.set(key, { ...episode, sourceUrl: episode.sourceUrl ?? previous?.sourceUrl, status: episode.mediaId ? "owned" : "missing" });
    } else if (episode.sourceUrl && !previous.sourceUrl) {
      episodes.set(key, { ...previous, sourceUrl: episode.sourceUrl });
    }
  }
  const weeks = new Map<string, { monday: string; sunday: string; cells: Partial<Record<ShowId, StageCell[]>> }>();
  for (const episode of [...episodes.values()].sort((a, b) => b.date.localeCompare(a.date))) {
    const start = startOfDay(episode.date);
    const weekday = new Date(`${episode.date}T00:00:00Z`).getUTCDay();
    const monday = start - ((weekday + 6) % 7) * day;
    const key = koreanDay(monday);
    const week = weeks.get(key) ?? { monday: key, sunday: koreanDay(monday + 6 * day), cells: {} };
    (week.cells[episode.show] ??= []).push(episode);
    weeks.set(key, week);
  }
  return [...weeks.values()];
}

export function summarizeStageCollection(
  weeks: readonly StageWeekRow[],
  shows: readonly ShowId[],
  isQueuedUrl?: (sourceUrl: string) => boolean,
): StageCollectionSummary {
  const counts = new Map<ShowId, { owned: number; missing: number; queued: number }>(
    shows.map(show => [show, { owned: 0, missing: 0, queued: 0 }]),
  );

  for (const week of weeks) {
    for (const show of shows) {
      const cells = week.cells[show];
      if (!cells?.length) continue;
      const bucket = counts.get(show)!;
      for (const cell of cells) {
        if (cell.status === "owned") {
          bucket.owned += 1;
        } else {
          bucket.missing += 1;
          if (cell.sourceUrl && isQueuedUrl?.(cell.sourceUrl)) {
            bucket.queued += 1;
          }
        }
      }
    }
  }

  let owned = 0;
  let missing = 0;
  let queued = 0;
  const byShow: StageShowSummary[] = shows.map(show => {
    const bucket = counts.get(show)!;
    const confirmed = bucket.owned + bucket.missing;
    owned += bucket.owned;
    missing += bucket.missing;
    queued += bucket.queued;
    return {
      show,
      owned: bucket.owned,
      missing: bucket.missing,
      queued: bucket.queued,
      confirmed,
      rate: confirmed > 0 ? Math.round((bucket.owned / confirmed) * 100) : null,
    };
  });

  const confirmed = owned + missing;
  return {
    owned,
    missing,
    queued,
    confirmed,
    rate: confirmed > 0 ? Math.round((owned / confirmed) * 100) : null,
    byShow,
  };
}

export function filterMissingStageWeeks(
  weeks: readonly StageWeekRow[],
  shows: readonly ShowId[],
): StageWeekRow[] {
  const filtered: StageWeekRow[] = [];
  for (const week of weeks) {
    const nextCells: Partial<Record<ShowId, StageCell[]>> = {};
    let hasMissing = false;
    for (const show of shows) {
      const missingCells = week.cells[show]?.filter(cell => cell.status === "missing") ?? [];
      if (missingCells.length > 0) {
        nextCells[show] = missingCells;
        hasMissing = true;
      }
    }
    if (hasMissing) {
      filtered.push({ monday: week.monday, sunday: week.sunday, cells: nextCells });
    }
  }
  return filtered;
}
