import { hasPerformanceTitle, possibleShows } from "./broadcast-stages";
import { featuredMusic } from "./featured-caption";
import { classify, koreanDay, musicShows, showIds, startOfDay, trackNames, type Candidate, type CollectionConfig, type ShowId } from "./person-collection-shared";

export type StageAppearance = { show: ShowId; song: string; date: string; mediaId?: string; sourceUrl?: string };
export type StageCell = StageAppearance & { status: "owned" | "missing" };

const allPrograms = { shows: showIds, tracks: "" };
const datePattern = "(?:20\\d{2}[.\\-/년]\\s*\\d{1,2}[.\\-/월]\\s*\\d{1,2}(?:일)?|\\d{6}|20\\d{6})";
const labelledDate = new RegExp(`(?:방송일|방영일|air[ -]?date)\\s*[:：]?\\s*(${datePattern})(?!\\d)|(?<!\\d)(${datePattern})\\s*(?:방송|방영|broadcast)`, "giu");
const bracketedDate = new RegExp(`^[[(]?(${datePattern})(?:[)\\]]|\\s)|[[(](${datePattern})[)\\]]`, "gu");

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
  const matches = explicit.length ? explicit : hasVerifiedProgram ? [...source.matchAll(bracketedDate)] : [];
  const dates = new Set(matches.map(match => parseStageDate(match[1] ?? match[2])));
  return dates.size === 1 ? [...dates][0] : null;
}

export function stageSong(value: unknown) {
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value.trim().replace(/\s+/g, " ").slice(0, 80) : "";
}
export const stageSongKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function namedStage(label: string) {
  const show = showIds.find(id => label.startsWith(`${musicShows[id]} · `));
  if (!show) return null;
  const song = stageSong(label.slice(musicShows[show].length + 3));
  return song ? { show, song } : null;
}

export function archivedAppearance(media: { id: string; title: string; memo: string | null }): StageAppearance | null {
  const memo = media.memo ?? "";
  const collectionLabel = memo.match(/^음악방송 · (.+)$/m)?.[1];
  const stored = collectionLabel ? namedStage(collectionLabel) : null;
  const music = featuredMusic(media.title, memo);
  const shows = possibleShows(allPrograms, `${media.title} ${music.stage}`);
  const show = stored?.show ?? (shows.length === 1 ? shows[0] : undefined);
  const song = stored?.song ?? stageSong(music.song);
  if (!show || !song || !shows.includes(show) || (!stored && !music.stage && !hasPerformanceTitle(media.title))) return null;
  const date = stageDate(memo) ?? stageDate(media.title, true);
  return date ? { show, song, date, mediaId: media.id } : null;
}

export function collectedAppearance(candidate: Candidate, config: CollectionConfig, person: string): StageAppearance | null {
  if (typeof candidate.stage !== "string" || typeof candidate.title !== "string" || typeof candidate.stageFilter?.tracks !== "string"
    || !Array.isArray(candidate.stageFilter.shows) || candidate.format === "shorts" || candidate.override) return null;
  const label = namedStage(candidate.stage);
  if (!label || !candidate.stageFilter.shows.includes(label.show)
    || !trackNames(candidate.stageFilter.tracks).some(song => stageSongKey(song) === stageSongKey(label.song))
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
export function stageWeeks(appearances: StageAppearance[], song: string) {
  const episodes = new Map<string, StageCell>();
  const selected = stageSongKey(song);
  for (const episode of appearances) {
    if (stageSongKey(episode.song) !== selected) continue;
    const key = `${episode.show}:${episode.date}`;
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
