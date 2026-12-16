import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findYtDlp } from "./downloader";
import { hasPerformanceTitle, matchBroadcastsOffline, type BroadcastChannelTarget } from "./broadcast-stages";
import { classify, collectionQuery, excludesChannel, excludesTitle, trackNames, type Candidate, type CollectionConfig, type Exclusion, type ExclusionReason } from "./person-collection-shared";

const execFileAsync = promisify(execFile);
const SEARCH_TIMEOUT_MS = 30_000;
const DETAIL_TIMEOUT_MS = 45_000;
const MAX_PLAYLIST_RESULTS = 80;
const DETAIL_BATCH_SIZE = 15;
const APPROX_DATE_BUFFER_MS = 35 * 86400_000;
const BLOCKED_AVAILABILITY = new Set(["private", "needs_auth", "subscriber_only", "premium_only"]);

type YtDlpEntry = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  timestamp?: unknown;
  upload_date?: unknown;
  channel?: unknown;
  uploader?: unknown;
  channel_id?: unknown;
  uploader_id?: unknown;
  playlist_channel_id?: unknown;
  playlist_uploader_id?: unknown;
  live_status?: unknown;
  availability?: unknown;
};

export function channelSearchQueries(config: CollectionConfig, name: string): string[] {
  const raw = collectionQuery(config, name).trim();
  const match = /^((?:"[^"]*"|[^\s"|]+)(?:\|(?:"[^"]*"|[^\s"|]+))*)(?:\s+(.*))?$/.exec(raw);
  let baseQueries: string[];
  if (match && raw.includes("|")) {
    const alts = match[1]
      .split("|")
      .map(part => part.replace(/^"|"$/g, "").trim())
      .filter(Boolean);
    const extra = match[2]?.trim() ?? "";
    const combined = alts.map(alt => (extra ? `${alt} ${extra}` : alt));
    const primary = combined[0];
    const ascii = combined.find((item, index) => index > 0 && /^[\x20-\x7e]+$/.test(item));
    const picked = ascii ? [primary, ascii] : combined.slice(0, 2);
    baseQueries = [...new Set(picked)];
  } else {
    baseQueries = [raw];
  }
  const songs = config.stage ? trackNames(config.stage.tracks) : [];
  const suffix = songs.length === 1 ? ` ${songs[0]}` : "";
  return baseQueries.map(q => `${q}${suffix}`.trim()).filter(Boolean);
}

function parseJsonLines(stdout: string): YtDlpEntry[] {
  const entries: YtDlpEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        entries.push(parsed as YtDlpEntry);
      }
    } catch {}
  }
  return entries;
}

async function runYtDlpJsonLines(args: string[], timeoutMs: number): Promise<YtDlpEntry[]> {
  try {
    const { stdout } = await execFileAsync(findYtDlp(), args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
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

function parseEntryTimestamp(entry: YtDlpEntry): number | null {
  if (typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp) && entry.timestamp > 0) {
    return entry.timestamp * 1000;
  }
  if (typeof entry.upload_date === "string" && /^\d{8}$/.test(entry.upload_date)) {
    const isoDate = `${entry.upload_date.slice(0, 4)}-${entry.upload_date.slice(4, 6)}-${entry.upload_date.slice(6, 8)}T00:00:00Z`;
    const parsed = Date.parse(isoDate);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pickString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function searchBroadcastChannelWithYtDlp(options: {
  config: CollectionConfig;
  name: string;
  target: BroadcastChannelTarget;
  from: number;
  until: number;
  skipIds?: Map<string, "duplicate" | "ignored">;
}): Promise<{ scanned: number; candidates: Candidate[]; excluded: Exclusion[] }> {
  const { config, name, target, from, until, skipIds } = options;
  if (!config.stage) return { scanned: 0, candidates: [], excluded: [] };

  const queries = channelSearchQueries(config, name);
  const byId = new Map<string, YtDlpEntry>();
  let scanned = 0;
  const excluded: Exclusion[] = [];
  const channelName = (row: YtDlpEntry) => pickString(row.channel) || pickString(row.uploader) || (target.handle ? `@${target.handle}` : target.url);
  const reject = (reason: ExclusionReason, row: YtDlpEntry, date = parseEntryTimestamp(row)) => {
    const id = pickString(row.id);
    const video: Candidate | undefined = /^[\w-]{11}$/.test(id) ? {
      id, title: pickString(row.title).slice(0, 300) || id, channel: channelName(row),
      publishedAt: date !== null && Number.isFinite(date) ? new Date(date).toISOString() : "", duration: 0, reason: "",
    } : undefined;
    excluded.push({ reason, video });
  };

  for (const query of queries) {
    const searchUrl = `${target.url}/search?query=${encodeURIComponent(query)}`;
    const rows = await runYtDlpJsonLines(
      [
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        "--ignore-errors",
        "--playlist-end",
        String(MAX_PLAYLIST_RESULTS),
        "--extractor-args",
        "youtubetab:approximate_date",
        searchUrl,
      ],
      SEARCH_TIMEOUT_MS,
    );
    scanned += rows.length;
    for (const row of rows) {
      const id = pickString(row.id);
      if (!/^[\w-]{11}$/.test(id)) { reject("unavailable", row); continue; }
      if (byId.has(id)) { reject("duplicate", row); continue; }
      byId.set(id, row);
    }
  }

  const prelim: { id: string; title: string; channelId?: string; handle?: string; approxMs: number | null; row: YtDlpEntry }[] = [];
  for (const [id, row] of byId) {
    const liveStatus = pickString(row.live_status);
    if (liveStatus === "is_live" || liveStatus === "is_upcoming") { reject("live", row); continue; }
    const title = pickString(row.title);
    if (!title) { reject("unavailable", row); continue; }
    const approxMs = parseEntryTimestamp(row);
    if (approxMs !== null && approxMs < from - APPROX_DATE_BUFFER_MS) { reject("date", row); continue; }
    const known = skipIds?.get(id);
    if (known) { reject(known, row); continue; }
    if (excludesChannel(config, channelName(row))) { reject("channel", row); continue; }
    if (excludesTitle(config, title)) { reject("keyword", row); continue; }

    const channelId = pickString(row.channel_id) || pickString(row.playlist_channel_id) || target.channelId;
    const handle = pickString(row.uploader_id) || pickString(row.playlist_uploader_id) || target.handle;
    prelim.push({ id, title, channelId: channelId || undefined, handle: handle || undefined, approxMs, row });
  }
  if (!prelim.length) return { scanned, candidates: [], excluded };

  const stages = matchBroadcastsOffline(config.stage, prelim);
  const matched = prelim.filter(item => {
    if (!stages.has(item.id)) { reject("stage", item.row); return false; }
    if (classify(config, item.title, "", name, true) === "skip") { reject("mismatch", item.row); return false; }
    return true;
  });
  if (!matched.length) return { scanned, candidates: [], excluded };

  const details = new Map<string, YtDlpEntry>();
  for (let i = 0; i < matched.length; i += DETAIL_BATCH_SIZE) {
    const batch = matched.slice(i, i + DETAIL_BATCH_SIZE);
    const urls = batch.map(item => `https://www.youtube.com/watch?v=${item.id}`);
    const rows = await runYtDlpJsonLines(
      ["--skip-download", "--dump-json", "--no-playlist", "--no-warnings", "--ignore-errors", ...urls],
      DETAIL_TIMEOUT_MS,
    ).catch(() => [] as YtDlpEntry[]);
    for (const row of rows) {
      const id = pickString(row.id);
      if (id) details.set(id, row);
    }
  }

  const candidates: Candidate[] = [];
  for (const item of matched) {
    const detail = details.get(item.id);
    if (detail) {
      const liveStatus = pickString(detail.live_status);
      const availability = pickString(detail.availability);
      if (liveStatus === "is_live" || liveStatus === "is_upcoming" || BLOCKED_AVAILABILITY.has(availability)) {
        reject(liveStatus === "is_live" || liveStatus === "is_upcoming" ? "live" : "unavailable", { ...item.row, ...detail });
        continue;
      }
    }
    const exactMs = detail ? parseEntryTimestamp(detail) : null;
    const date = exactMs ?? item.approxMs;
    if (date === null || !Number.isFinite(date) || date < from || date >= until) { reject("date", { ...item.row, ...detail }, date); continue; }

    const title = (detail ? pickString(detail.title) : "") || item.title;
    const stage = stages.get(item.id);
    const match = classify(config, title, "", name, Boolean(stage));
    if (match === "skip") { reject(excludesTitle(config, title) ? "keyword" : "mismatch", { ...item.row, ...detail }, date); continue; }

    const rawDuration = detail?.duration ?? item.row.duration;
    const duration = typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration >= 0 ? Math.round(rawDuration) : 0;
    const channel = (detail ? (pickString(detail.channel) || pickString(detail.uploader)) : "")
      || pickString(item.row.channel)
      || pickString(item.row.uploader)
      || (target.handle ? `@${target.handle}` : target.url);

    if (excludesChannel(config, channel)) { reject("channel", { ...item.row, ...detail }, date); continue; }
    candidates.push({
      stage,
      stageFilter: config.stage,
      id: item.id,
      title: title.slice(0, 300),
      channel,
      publishedAt: new Date(date).toISOString(),
      duration,
      reason: config.reviewOnly
        ? "승인 후 등록"
        : match === "review"
          ? "인물 확인 필요"
          : config.stage && !config.stage.tracks && !hasPerformanceTitle(title)
            ? "무대 여부 확인 필요"
            : "",
    });
  }

  return { scanned, candidates, excluded };
}
