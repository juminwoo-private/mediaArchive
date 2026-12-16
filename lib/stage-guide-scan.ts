import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findYtDlp } from "./downloader";
import { broadcastChannelTargets, hasPerformanceTitle, possibleShows, type BroadcastChannelTarget } from "./broadcast-stages";
import { extractSongQueryCandidates } from "./media-album";
import { romanMatchKey } from "./korean-romanize";
import { mentions, showGroups, type ShowId } from "./person-collection-shared";
import { archivedStageMetadata, stageDate, stageSong, stageSongKey, stageSongsMatch, type StageAppearance } from "./stage-guide";
import { storeStageConfirmation } from "./stage-guide-store";

const execFileAsync = promisify(execFile);
const SCAN_TIMEOUT_MS = 25_000;
const MAX_PLAYLIST_END = 25;
const SCAN_CONCURRENCY = 4;

export interface ScannedVideoEntry {
  id?: unknown;
  title?: unknown;
}

export interface ScanStagesResult {
  scannedChannels: number;
  failedChannels: number;
  found: number;
  saved: number;
  existing: number;
  failedSaves: number;
  shows: ShowId[];
  episodes: StageAppearance[];
}

export type RunYtDlpSearch = (searchUrl: string, playlistEnd?: number) => Promise<ScannedVideoEntry[]>;

const scanLocks = (globalThis as unknown as {
  __stageGuideScanLocks?: Map<string, Promise<ScanStagesResult>>;
}).__stageGuideScanLocks ??= new Map<string, Promise<ScanStagesResult>>();

function parseJsonLines(stdout: string): ScannedVideoEntry[] {
  const entries: ScannedVideoEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        entries.push(parsed as ScannedVideoEntry);
      }
    } catch {
      // ignore malformed JSON line
    }
  }
  return entries;
}

async function defaultRunYtDlpSearch(searchUrl: string, playlistEnd = MAX_PLAYLIST_END): Promise<ScannedVideoEntry[]> {
  const args = [
    "--flat-playlist",
    "--dump-json",
    "--no-warnings",
    "--ignore-errors",
    "--playlist-end",
    String(playlistEnd),
    searchUrl,
  ];
  try {
    const { stdout } = await execFileAsync(findYtDlp(), args, {
      windowsHide: true,
      timeout: SCAN_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return parseJsonLines(stdout);
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stdout?: string | Buffer };
    if (err?.code === "ENOENT") throw err;
    const stdout = typeof err?.stdout === "string"
      ? err.stdout
      : Buffer.isBuffer(err?.stdout)
        ? err.stdout.toString("utf8")
        : "";
    const parsed = parseJsonLines(stdout);
    if (parsed.length > 0) return parsed;
    throw error;
  }
}

function compact(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function titleMatchesArtist(title: string, artistTerms: readonly string[]): boolean {
  const norm = title.normalize("NFKC");
  const titleCompact = compact(norm);
  for (const term of artistTerms) {
    const clean = term.trim();
    if (!clean) continue;
    if (mentions(norm, clean)) return true;
    const tc = compact(clean);
    if (tc.length >= 2 && titleCompact.includes(tc)) return true;
    const tr = romanMatchKey(clean);
    if (tr.length >= 3 && romanMatchKey(norm).includes(tr)) return true;
  }
  return false;
}

function titleMatchesSong(
  title: string,
  personName: string,
  songTerms: readonly string[],
): boolean {
  return extractSongQueryCandidates(title, null, personName)
    .some(candidate => songTerms.some(term => stageSongsMatch(candidate, term)));
}

/** 보관함 영상 제목들에서 아티스트의 추가 별칭(괄호 영문명 등)을 추출한다. */
export function collectArtistAliasesFromTitles(personName: string, titles: readonly string[]): string[] {
  const aliases = new Set<string>();
  aliases.add(personName.trim());
  const baseWords = personName.trim().split(/\s+/).filter(w => w.length >= 2);
  if (baseWords.length === 2) aliases.add(baseWords[0]);

  const romanPerson = romanMatchKey(personName);
  for (const title of titles) {
    const norm = title.normalize("NFKC");
    for (const match of norm.matchAll(/([^\s()[\]]{2,30})\s*\(([^()]{2,30})\)/g)) {
      const outer = match[1].trim();
      const inner = match[2].trim();
      const outerMatches = outer === personName || (romanPerson.length >= 3 && romanMatchKey(outer) === romanPerson);
      const innerMatches = inner === personName || (romanPerson.length >= 3 && romanMatchKey(inner) === romanPerson);
      if (outerMatches && !/^[0-9]+$/.test(inner)) aliases.add(inner);
      if (innerMatches && !/^[0-9]+$/.test(outer)) aliases.add(outer);
    }
  }
  return [...aliases].filter(a => a.length >= 2);
}

async function scanSingleChannel(
  target: BroadcastChannelTarget,
  queries: readonly string[],
  personName: string,
  artistTerms: readonly string[],
  songTerms: readonly string[],
  canonicalSong: string,
  runSearch: RunYtDlpSearch,
  playlistEnd: number,
  range?: { from?: string; to?: string },
): Promise<{ episodes: StageAppearance[]; failed: boolean }> {
  const found: StageAppearance[] = [];
  const seenKeys = new Set<string>();
  let anySuccess = false;

  for (const query of queries) {
    const searchUrl = `${target.url}/search?query=${encodeURIComponent(query)}`;
    let rows: ScannedVideoEntry[];
    try {
      rows = await runSearch(searchUrl, playlistEnd);
      anySuccess = true;
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err?.code === "ENOENT") throw error;
      continue;
    }

    for (const row of rows) {
      const videoId = typeof row.id === "string" ? row.id.trim() : "";
      const title = typeof row.title === "string" ? row.title.trim() : "";
      if (!/^[\w-]{11}$/.test(videoId) || !title) continue;

      const shows = possibleShows({ shows: target.shows, tracks: "" }, title);
      if (!shows.length || !hasPerformanceTitle(title)) continue;

      const date = stageDate(title, true);
      if (!date) continue;
      if (range?.from && date < range.from) continue;
      if (range?.to && date > range.to) continue;

      if (!titleMatchesArtist(title, artistTerms)) continue;
      if (canonicalSong && !titleMatchesSong(title, personName, songTerms)) continue;
      const song = canonicalSong || archivedStageMetadata({ title, memo: null }, personName).song;
      if (!song || (!canonicalSong && artistTerms.some(name => compact(name) === compact(song)))) continue;

      for (const show of shows) {
        const key = `${show}:${date}:${stageSongKey(song)}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        found.push({
          show,
          song,
          date,
          sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
        });
      }
    }

    if (canonicalSong && found.length > 0) break;
  }

  return { episodes: found, failed: !anySuccess };
}

/**
 * 공식 음악방송 YouTube 채널을 yt-dlp로 검색해 해당 가수·곡의 본무대 방송일과 근거 링크를 저장한다.
 */
export async function scanBroadcastStagesForSong(options: {
  person: { id: string; name: string };
  song: string;
  shows?: readonly ShowId[];
  from?: string;
  to?: string;
  artistAliases?: readonly string[];
  songAliases?: readonly string[];
  runYtDlp?: RunYtDlpSearch;
  saveConfirmation?: (personId: string, episode: StageAppearance) => Promise<"saved" | "existing" | void>;
}): Promise<ScanStagesResult> {
  const canonicalSong = stageSong(options.song);
  if (!options.person.id || !options.person.name.trim()) {
    throw new Error("가수를 먼저 선택해 주세요.");
  }

  const from = options.from?.trim() || undefined;
  const to = options.to?.trim() || undefined;
  const lockKey = `${options.person.id}:${stageSongKey(canonicalSong)}:${from ?? ""}:${to ?? ""}`;
  const active = scanLocks.get(lockKey);
  if (active) return active;

  const task = (async (): Promise<ScanStagesResult> => {
    const artistTerms = [...new Set([
      options.person.name.trim(),
      ...(options.artistAliases ?? []).map(s => s.trim()),
    ].filter(Boolean))];

    const songTerms = [...new Set([
      canonicalSong,
      ...(options.songAliases ?? []).map(s => stageSong(s)),
    ].filter(Boolean))];

    const primaryArtistQuery = options.person.name.trim();
    const asciiArtistQuery = artistTerms.find(a => a !== primaryArtistQuery && /^[A-Za-z0-9][A-Za-z0-9\s.&!'-]*$/.test(a));
    const queries = [`${primaryArtistQuery} ${canonicalSong}`.trim()];
    if (asciiArtistQuery) {
      const alt = `${asciiArtistQuery} ${canonicalSong}`.trim();
      if (!queries.includes(alt)) queries.push(alt);
    }

    const targets = broadcastChannelTargets(options.shows ?? showGroups[0].ids);
    const runSearch = options.runYtDlp ?? defaultRunYtDlpSearch;
    const save = options.saveConfirmation ?? ((personId, episode) => storeStageConfirmation(personId, episode, true));
    const playlistEnd = from || to ? 40 : MAX_PLAYLIST_END;

    const results: { episodes: StageAppearance[]; failed: boolean }[] = new Array(targets.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const idx = cursor++;
        results[idx] = await scanSingleChannel(
          targets[idx],
          queries,
          options.person.name,
          artistTerms,
          songTerms,
          canonicalSong,
          runSearch,
          playlistEnd,
          { from, to },
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, targets.length) }, worker));

    const deduped = new Map<string, StageAppearance>();
    let failedChannels = 0;
    for (const r of results) {
      if (r.failed) failedChannels++;
      for (const ep of r.episodes) {
        const key = `${ep.show}:${ep.date}:${stageSongKey(ep.song)}`;
        if (!deduped.has(key)) deduped.set(key, ep);
      }
    }

    const episodes = [...deduped.values()].sort((a, b) => b.date.localeCompare(a.date));
    let saved = 0;
    let existing = 0;
    let failedSaves = 0;
    for (const ep of episodes) {
      try {
        const outcome = await save(options.person.id, ep);
        if (outcome === "existing") existing++;
        else saved++;
      } catch {
        failedSaves++;
      }
    }

    return {
      scannedChannels: targets.length,
      failedChannels,
      found: episodes.length,
      saved,
      existing,
      failedSaves,
      shows: [...new Set(episodes.map(e => e.show))],
      episodes,
    };
  })();

  scanLocks.set(lockKey, task);
  try {
    return await task;
  } finally {
    if (scanLocks.get(lockKey) === task) {
      scanLocks.delete(lockKey);
    }
  }
}
