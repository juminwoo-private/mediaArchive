import { observeWork } from "./background-work";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import seed from "./music-chart-seed.json";
import { chartCheckTime, chartDay } from "./music-chart-schedule";
import { findCatalogCover, verifiedChartCover, type ChartCover } from "./music-chart-artwork";
import { dataDirectory } from "./runtime-paths";

export type ChartTerm = "week" | "month";

export interface ChartEntry {
  key: string;
  date: string;
  end: string;
  title: string;
  artist: string;
  source: string;
  cover: string;
  artwork?: ChartCover | null;
}

export interface ChartVideo {
  id: string;
  title: string;
  channel: string;
  image: string;
}

export interface ChartPortrait {
  image: string;
  source: string;
  credit: string;
  license?: string;
  licenseUrl?: string;
}

interface ChartCache {
  checkedAt: number;
  rows: CachedChartEntry[];
  backfillAfter?: string;
}

interface CachedChartEntry extends ChartEntry {
  catalogCoverMissing?: true;
}

export interface ChartData {
  asOf: number;
  week: ChartEntry[];
  month: ChartEntry[];
  checkedAt: Record<ChartTerm, number>;
  delayed: Record<ChartTerm, boolean>;
}

export const chartVideos: Record<string, ChartVideo> = seed.videos;
export const chartPortraits: Record<string, ChartPortrait> = seed.portraits;

const circle = "https://circlechart.kr";
const page = "/page_chart/onoff.circle";
const terms = ["week", "month"] as const;
const runtime = globalThis as typeof globalThis & {
  chartChecks?: Partial<Record<ChartTerm, Promise<void>>>;
  musicChartJob?: { timer?: ReturnType<typeof setTimeout>; daily: true; delayed: Record<ChartTerm, boolean> };
};

function cachePath(term: ChartTerm) {
  return path.join(dataDirectory(), "music-charts", term + ".json");
}

async function readCache(term: ChartTerm): Promise<ChartCache> {
  try {
    const cached = JSON.parse(await readFile(cachePath(term), "utf8")) as ChartCache;
    if (Number.isFinite(cached.checkedAt) && Array.isArray(cached.rows)) return cached;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("인기곡 차트 캐시를 읽지 못했습니다.", error);
    }
  }
  return { checkedAt: 0, rows: [] };
}

export function mergeChart(term: ChartTerm, rows: ChartEntry[]) {
  const entries = new Map<string, ChartEntry>(seed[term].map(row => [row.key, row]));
  for (const row of rows) entries.set(row.key, row);
  return [...entries.values()].sort((a, b) => a.date.localeCompare(b.date)).map(row => {
    const artwork = verifiedChartCover(row.title, row.artist);
    return artwork ? { ...row, artwork } : row;
  });
}

export async function readChartData(): Promise<ChartData> {
  const [week, month] = await Promise.all(terms.map(readCache));
  return {
    asOf: Date.now(),
    week: mergeChart("week", week.rows),
    month: mergeChart("month", month.rows),
    checkedAt: { week: week.checkedAt, month: month.checkedAt },
    delayed: runtime.musicChartJob?.delayed ?? { week: false, month: false },
  };
}

async function requestChart<T>(endpoint: string, params: Record<string, string>) {
  const response = await fetch(circle + endpoint, {
    method: "POST",
    body: new URLSearchParams(params),
    headers: { Referer: circle + page, "X-Requested-With": "XMLHttpRequest" },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("Circle Chart HTTP " + response.status);
  const result = await response.json() as {
    ResultStatus: string;
    FormToMap: Record<string, string>;
    List?: T[] | Record<string, T>;
  };
  if (result.ResultStatus !== "OK" || !result.List ||
      Object.entries(params).some(([key, value]) => key !== "curUrl" && String(result.FormToMap?.[key]) !== value)) {
    throw new Error("Unexpected Circle Chart response");
  }
  return Object.values(result.List);
}

function weekPeriod(raw: string) {
  const [date, end] = raw.replace(/\s/g, "").replaceAll(".", "-").split("~");
  if (!date || !end || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(end)
      || Date.parse(end) - Date.parse(date) !== 6 * 86_400_000) throw new Error("Invalid Circle Chart week");
  return { date, end };
}

function decode(value: string) {
  const named: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (token, entity: string) => {
    if (!entity.startsWith("#")) return named[entity] ?? token;
    const value = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return value <= 0x10ffff ? String.fromCodePoint(value) : token;
  }).trim();
}

async function winner(term: ChartTerm, key: string, raw: string): Promise<ChartEntry> {
  const params = {
    nationGbn: "T", serviceGbn: "ALL", termGbn: term,
    hitYear: key.slice(0, 4), targetTime: key.slice(4), yearTime: "3",
  };
  const source = circle + page + "?" + new URLSearchParams(params);
  const chart = await requestChart<{ SERVICE_RANKING: string; SONG_NAME: string; ARTIST_NAME: string; ALBUMIMG?: string }>(
    "/data/api/chart/onoff", { ...params, curUrl: source.slice("https://".length) });
  const leaders = chart.filter(row => String(row.SERVICE_RANKING) === "1");
  if (leaders.length !== 1) throw new Error("Invalid Circle Chart rank");
  const row = leaders[0];
  const title = decode(row.SONG_NAME);
  const artist = decode(row.ARTIST_NAME);
  if (!title || !artist) throw new Error("Missing Circle Chart credit");
  const month = key.slice(0, 4) + "-" + key.slice(4);
  const period = term === "week" ? weekPeriod(raw) : { date: month, end: month };
  return {
    ...period, key, title, artist, source,
    cover: row.ALBUMIMG?.startsWith("/uploadDir/") ? circle + row.ALBUMIMG : "",
  };
}

function needsCatalogCover(row: CachedChartEntry) {
  return !row.artwork && !row.catalogCoverMissing && !chartVideos[row.title + "\n" + row.artist];
}

async function updateCatalogCover(row: CachedChartEntry) {
  const artwork = verifiedChartCover(row.title, row.artist) ?? await findCatalogCover(row.title, row.artist);
  if (artwork) row.artwork = artwork;
  if (artwork === null) row.catalogCoverMissing = true;
}

export function refreshChart(term: ChartTerm, force = false) {
  const checks = runtime.chartChecks ??= {} as Partial<Record<ChartTerm, Promise<void>>>;
  return checks[term] ??= observeWork("chart:" + term, (term === "week" ? "주간" : "월간") + " 인기곡 확인", () => updateChart(term, force))
    .then(() => { if (runtime.musicChartJob) runtime.musicChartJob.delayed[term] = false; })
    .catch(error => {
      if (runtime.musicChartJob) runtime.musicChartJob.delayed[term] = true;
      throw error;
    })
    .finally(() => { delete checks[term]; });
}

async function updateChart(term: ChartTerm, force: boolean) {
  const existing = await readCache(term);
  if (!force && existing.checkedAt >= chartCheckTime(Date.now())) return;
  const source = await requestChart<{ TimeKey: string; strTimes: string }>(
    "/data/api/chart_func/onoff/datelist", { termGbn: term, yearTime: "3" });
  const keyPattern = term === "week" ? /^\d{4}(0[1-9]|[1-4][0-9]|5[0-3])$/ : /^\d{4}(0[1-9]|1[0-2])$/;
  const indexed = new Map(source.filter(row => keyPattern.test(row.TimeKey)).map(row => [row.TimeKey, row.strTimes]));
  const keys = [...indexed.keys()].sort();
  const latest = keys.at(-1);
  const bundled = seed[term].at(-1)!.key;
  if (!latest || latest < bundled) throw new Error("Incomplete Circle Chart date index");
  const saved = new Map(existing.rows.map(row => [row.key, row]));
  const missing = keys.filter(key => key > bundled && key !== latest && !saved.has(key));
  const batchStart = Math.max(0, missing.findIndex(key => key > (existing.backfillAfter ?? "")));
  const batch = missing.slice(batchStart, batchStart + 16);
  const pendingCovers = existing.rows.filter(row => row.key !== latest && needsCatalogCover(row)).slice(-2);
  const errors: unknown[] = [];
  for (const key of [latest, ...batch]) {
    try {
      const row: CachedChartEntry = await winner(term, key, indexed.get(key) ?? "");
      const previous = saved.get(key);
      if (previous?.title === row.title && previous.artist === row.artist) {
        row.artwork = previous.artwork;
        row.catalogCoverMissing = previous.catalogCoverMissing;
      }
      if (needsCatalogCover(row)) await updateCatalogCover(row);
      saved.set(key, row);
    } catch (error) {
      errors.push(error);
    }
  }
  for (const row of pendingCovers) await updateCatalogCover(row);
  const rows = mergeChart(term, [...saved.values()]).filter(row => saved.has(row.key));
  const file = cachePath(term);
  const temp = file + "." + randomUUID() + ".tmp";
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const checkedAt = errors.length ? existing.checkedAt : Date.now();
    const backfillAfter = missing.length > batch.length || errors.length ? batch.at(-1) ?? latest : undefined;
    await writeFile(temp, JSON.stringify({ checkedAt, rows, backfillAfter }), "utf8");
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  if (errors.length) throw new AggregateError(errors, "일부 차트 기간을 가져오지 못했습니다.");
}

export function startMusicChartUpdates() {
  if (runtime.musicChartJob?.daily) return;
  // Replace the old interval when a running development server loads this schedule.
  clearTimeout(runtime.musicChartJob?.timer);
  const job: NonNullable<typeof runtime.musicChartJob> = { daily: true, delayed: { week: false, month: false } };
  runtime.musicChartJob = job;
  const check = async () => {
    try {
      await Promise.all(terms.map(async term => {
        try {
          await refreshChart(term);
          job.delayed[term] = false;
        } catch (error) {
          job.delayed[term] = true;
          console.error("인기곡 차트 자동 갱신 실패 (" + term + ")", error);
        }
      }));
    } finally {
      const now = Date.now();
      job.timer = setTimeout(() => void check(), chartCheckTime(now) + chartDay - now);
      job.timer.unref();
    }
  };
  void check();
}
