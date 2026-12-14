import { broadcastChannelTargets, hasPerformanceTitle, matchBroadcasts, possibleShows } from "./broadcast-stages";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getYouTubeVideoId } from "@/lib/media-url";
import { DiscoveryError, durationSeconds, youtubeRequest, type YouTubeVideo } from "./discovery";
import { DiscoveryQuotaError, discoveryQuota, nextQuotaReset } from "./discovery-quota";
import {
  classify, collectionQuery, endOfDay, koreanDay, startOfDay, searchChanged, trackNames, type Candidate, type CollectionConfig, type CollectionStatus, type VideoFormat,
} from "./person-collection-shared";
import { searchBroadcastChannelWithYtDlp } from "./ytdlp-collection";

type Tx = Prisma.TransactionClient;
type Cursor = {
  aliasQuery?: string; from: number; until?: number; runUntil?: number; token?: string;
  windowScanned?: number; boundary?: number;
  ytdlp?: { index: number; total: number };
  filterVersion?: number; rechecked?: boolean;
  pages?: number; scanned?: number; added?: number; countFrom?: number;
};
type Rule = {
  personId: string; ownerId: string; config: string; cursor: string; nextAt: string | null;
  lastAt: string | null; note: string; leaseUntil: string | null;
};
const pageDelay = 3000;
const hour = 3600_000;
const SEARCH_WINDOW_CAP = 400;
const hasMore = (cursor: Partial<Cursor>) => Boolean(cursor.token || cursor.until != null || cursor.ytdlp != null);
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const initialUpperBound = (config: CollectionConfig, now = Date.now()) =>
  config.until ? Math.min(now, endOfDay(config.until)) : now;
const fixedRangeComplete = (config: CollectionConfig, runUntil: number, now = Date.now()) =>
  Boolean(config.until && endOfDay(config.until) <= Math.max(runUntil, now));

// Portable installations may already have a library without the latest migration.
let ready: Promise<void> | undefined;
async function createTables() {
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "PersonCollectionRule" (
  "personId" TEXT NOT NULL PRIMARY KEY REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "config" TEXT NOT NULL, "cursor" TEXT NOT NULL, "nextAt" TEXT, "lastAt" TEXT,
  "lease" TEXT, "leaseUntil" TEXT, "note" TEXT NOT NULL
)`;
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "PersonCollectionItem" (
  "personId" TEXT NOT NULL REFERENCES "PersonCollectionRule"("personId") ON DELETE CASCADE ON UPDATE CASCADE,
  "videoId" TEXT NOT NULL, "status" TEXT NOT NULL, "payload" TEXT NOT NULL, "actionAt" TEXT NOT NULL,
  PRIMARY KEY ("personId", "videoId")
)`;
  await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "PersonCollectionItem_personId_status_actionAt_idx"
ON "PersonCollectionItem"("personId", "status", "actionAt")`;
  await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "PersonCollectionItem_videoId_status_idx"
ON "PersonCollectionItem"("videoId", "status")`;
}
function ensureTables() {
  return ready ??= createTables().catch(error => { ready = undefined; throw error; });
}

// Legacy workers and restored lists may contain unverified results. Keep them
// recoverable without counting, approving or deduplicating them as current hits.
const matchesRule = Prisma.sql`EXISTS (
  SELECT 1 FROM PersonCollectionRule r WHERE r.personId=PersonCollectionItem.personId
    AND (coalesce(json_extract(r.config,'$.format'),'all')='all'
      OR json_extract(payload,'$.format')=json_extract(r.config,'$.format'))
    AND (json_extract(r.config,'$.stage') IS NULL OR (
      json_extract(payload,'$.stage') IS NOT NULL
      AND json_extract(payload,'$.stageFilter')=json_extract(r.config,'$.stage')))
)`;

export async function collectionOverview() {
  await ensureTables();
  const rows = await prisma.$queryRaw<{ personId: string; nextAt: string | null; waiting: bigint }[]>`SELECT r.personId, r.nextAt,
    (SELECT COUNT(*) FROM PersonCollectionItem WHERE PersonCollectionItem.personId=r.personId AND status='review' AND ${matchesRule}) AS waiting
    FROM PersonCollectionRule r`;
  return rows.map(row => ({ id: row.personId, enabled: !!row.nextAt, waiting: Number(row.waiting) }));
}

// Bind confirmation to the complete queue, including rows beyond the preview limit.
async function reviewSnapshot(tx: Tx, personId: string) {
  const rows = await tx.$queryRaw<{videoId: string; actionAt: string}[]>`
    SELECT videoId, actionAt FROM PersonCollectionItem
    WHERE personId=${personId} AND status='review' AND ${matchesRule} ORDER BY videoId`;
  const reviewVersion = createHash("sha256").update(JSON.stringify([personId, rows])).digest("hex");
  return { waiting: rows.length, reviewVersion };
}

export async function clearReviewQueue(personId: string, version: string) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const snapshot = await reviewSnapshot(tx, personId);
    if (snapshot.reviewVersion !== version) return null;
    // Keep metadata for undo, but allow a later search to consider the video again.
    return tx.$executeRaw`UPDATE PersonCollectionItem SET status='cleared',actionAt=${iso()}
      WHERE personId=${personId} AND status='review' AND ${matchesRule}`;
  });
}

export async function restoreCleared(personId: string) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [rule] = await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`;
    if (!rule) return 0;
    let sinceIso = "";
    let untilIso = "";
    let excludes: string[] = [];
    try {
      const parsed = JSON.parse(rule.config) as CollectionConfig;
      sinceIso = iso(startOfDay(parsed.since));
      untilIso = parsed.until ? iso(endOfDay(parsed.until)) : "";
      excludes = parsed.exclude.split(",").map(s => s.normalize("NFC").toLowerCase().trim()).filter(Boolean);
    } catch {
      // 설정 파싱이 불가능하면 기존 규칙 조건만으로 복원
    }
    const rows = await tx.$queryRaw<{ videoId: string; payload: string }[]>`
      SELECT videoId, payload FROM PersonCollectionItem WHERE personId=${personId} AND status='cleared' AND ${matchesRule}`;
    const validIds = rows
      .filter(row => {
        try {
          const data = JSON.parse(row.payload) as { publishedAt?: string; title?: string };
          if (sinceIso && typeof data.publishedAt === "string" && data.publishedAt < sinceIso) return false;
          if (untilIso && typeof data.publishedAt === "string" && data.publishedAt >= untilIso) return false;
          if (excludes.length && typeof data.title === "string") {
            const lowerTitle = data.title.normalize("NFC").toLowerCase();
            if (excludes.some(word => lowerTitle.includes(word))) return false;
          }
          return true;
        } catch {
          return false;
        }
      })
      .map(row => row.videoId);
    if (!validIds.length) return 0;
    return tx.$executeRaw`UPDATE PersonCollectionItem SET status='review',actionAt=${iso()}
      WHERE personId=${personId} AND status='cleared' AND videoId IN (${Prisma.join(validIds)})`;
  });
}

// Older dismissals kept only the video ID, so recovery requires a fresh search.
export async function releaseExclusions(personId: string, expected: number) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [rule] = await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`;
    if (!rule) return false;
    const config: CollectionConfig = JSON.parse(rule.config);
    const removed = await tx.$executeRaw`UPDATE PersonCollectionItem SET status='released' WHERE personId=${personId} AND status='ignored'
      AND (SELECT COUNT(*) FROM PersonCollectionItem WHERE personId=${personId} AND status='ignored')=${expected}`;
    if (!removed) return false;
    const cursor = JSON.stringify({ from: startOfDay(config.since) });
    const note = config.enabled ? "기준일부터 다시 검색 대기 중" : "일시 정지됨 · 재개 시 기준일부터 다시 검색";
    await tx.$executeRaw`UPDATE PersonCollectionRule SET cursor=${cursor},lease=NULL,leaseUntil=NULL,
      nextAt=${config.enabled ? iso() : null},note=${note} WHERE personId=${personId}`;
    return true;
  });
}

export async function collectionStatus(personId: string, reviewQuery = ""): Promise<CollectionStatus> {
  await ensureTables();
  const { rule, snapshot, pending, counts } = await prisma.$transaction(async tx => ({
    rule: (await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`)[0],
    counts: await tx.$queryRaw<{status: string; total: bigint}[]>`
      SELECT status, COUNT(*) AS total FROM PersonCollectionItem WHERE personId=${personId}
        AND (status NOT IN ('review','cleared') OR ${matchesRule}) GROUP BY status`,
    snapshot: await reviewSnapshot(tx, personId),
    pending: await tx.$queryRaw<{payload: string}[]>`
      SELECT payload FROM PersonCollectionItem WHERE personId=${personId} AND status='review' AND ${matchesRule}
        AND (${reviewQuery}='' OR instr(lower(json_extract(payload,'$.title')),lower(${reviewQuery}))>0
          OR instr(lower(json_extract(payload,'$.channel')),lower(${reviewQuery}))>0)
      ORDER BY actionAt DESC,videoId LIMIT 30`,
  }));
  const cursor: Partial<Cursor> = rule ? JSON.parse(rule.cursor) : {};
  const { used, limit, available } = (await discoveryQuota()).youtube;
  const count = (status: string) => Number(counts.find(row => row.status === status)?.total ?? 0);
  return {
    config: rule ? { format: "all", ...JSON.parse(rule.config) } : null, note: rule?.note ?? "",
    lastAt: rule?.lastAt ?? null, nextAt: rule?.nextAt ?? null,
    running: Boolean(rule?.leaseUntil && rule.leaseUntil > iso()),
    pending: pending.map(row => JSON.parse(row.payload)), ...snapshot,
    cleared: count("cleared"), ignored: count("ignored"), reviewQuery,
    progress: { countFrom: cursor.countFrom, pages: cursor.pages ?? 0, scanned: cursor.scanned ?? null, added: cursor.added ?? null, more: hasMore(cursor) },
    quota: { used, limit, available },
    registered: count("saved"), configured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
  };
}

// A pause must never write a stale form over a more recently saved search.
export async function setCollectionEnabled(personId: string, ownerId: string, enabled: boolean) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [rule] = await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`;
    if (!rule) return false;
    const config: CollectionConfig = JSON.parse(rule.config);
    if (config.enabled === enabled) return true;
    await tx.$executeRaw`UPDATE PersonCollectionRule SET config=${JSON.stringify({ ...config, enabled })},
      ownerId=${ownerId}, nextAt=${enabled ? iso() : null}, lease=NULL, leaseUntil=NULL,
      note=${enabled ? "검색 대기 중" : "일시 정지됨"} WHERE personId=${personId}`;
    return true;
  });
}

export async function saveCollection(personId: string, ownerId: string, config: CollectionConfig) {
  await ensureTables();
  await prisma.$transaction(async tx => {
    const [old] = await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`;
    const prev: CollectionConfig | undefined = old && JSON.parse(old.config);
    const reset = !prev || searchChanged(prev, config);
    const cursor = reset ? JSON.stringify({ from: startOfDay(config.since) }) : old.cursor;
    if (reset) await tx.$executeRaw`DELETE FROM PersonCollectionItem WHERE personId=${personId} AND status='review'`;
    await tx.$executeRaw`INSERT INTO PersonCollectionRule(personId,ownerId,config,cursor,nextAt,lastAt,note)
      VALUES(${personId},${ownerId},${JSON.stringify(config)},${cursor},${config.enabled ? iso() : null},
        ${reset ? null : old.lastAt},${config.enabled ? "검색 대기 중" : "일시 정지됨"})
      ON CONFLICT(personId) DO UPDATE SET ownerId=excluded.ownerId,config=excluded.config,cursor=excluded.cursor,
      nextAt=excluded.nextAt,lastAt=excluded.lastAt,note=excluded.note,lease=NULL,leaseUntil=NULL`;
  });
}

// YouTube's short duration search also includes regular videos.
// Probe only plausible Shorts, without downloading the page or following redirects.
async function detectFormat(item: Candidate): Promise<VideoFormat> {
  if (item.duration > 180) return "video";
  if (!/^[\w-]{11}$/.test(item.id)) return "unknown";
  try {
    const url = "https://www.youtube.com/shorts/" + item.id;
    const response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(3500) });
    if (response.status === 200 && response.headers.get("content-type")?.startsWith("text/html")) return "shorts";
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      const target = new URL(location, url);
      if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(target.hostname) &&
          target.pathname === "/watch" && target.searchParams.get("v") === item.id) return "video";
    }
  } catch { /* Timeouts and unrecognized responses must not become automatic registrations. */ }
  return "unknown";
}

export async function filterCollectionFormat(items: Candidate[], format: CollectionConfig["format"]) {
  if (!format || format === "all") return items;
  const result: Candidate[] = [];
  for (let i = 0; i < items.length; i += 4) {
    const batch = items.slice(i, i + 4);
    const types = await Promise.all(batch.map(detectFormat));
    for (const [index, item] of batch.entries()) {
      const type = types[index];
      if (type === format) result.push({ ...item, format: type });
    }
  }
  return result;
}

async function searchPage(config: CollectionConfig, cursor: Cursor, name: string, personId: string) {
  // Freeze the upper bound across pages, including when the server restarts.
  const until = cursor.until ?? initialUpperBound(config);
  const runUntil = cursor.runUntil ?? until;
  const params: Record<string, string> = {
    part: "snippet", type: "video", order: "date", q: collectionQuery(config, name), maxResults: "50",
    publishedAfter: iso(cursor.from - 1000), publishedBefore: iso(until),
    regionCode: "KR", relevanceLanguage: "ko", videoEmbeddable: "true",
  };
  if (config.stage) {
    const songs = trackNames(config.stage.tracks);
    if (songs.length === 1) params.q += " " + songs[0];
  }
  if (config.format === "shorts") params.videoDuration = "short";
  if (cursor.token) params.pageToken = cursor.token;
  const page = await youtubeRequest<{ items?: {id: {videoId?: string}; snippet?: {publishedAt?: string}}[]; nextPageToken?: string }>("search", params);
  const pageItems = page.items ?? [];
  const pageTimestamps = new Map<string, number>();
  const recordPageTimestamp = (videoId?: string, publishedAt?: string) => {
    if (!videoId || !publishedAt) return;
    const ts = Date.parse(publishedAt);
    if (Number.isFinite(ts) && ts >= cursor.from && ts < until) {
      pageTimestamps.set(videoId, ts);
    }
  };
  for (const item of pageItems) recordPageTimestamp(item.id?.videoId, item.snippet?.publishedAt);
  const ids = [...new Set(pageItems.map(item => item.id?.videoId).filter((id): id is string => !!id && /^[\w-]{11}$/.test(id)))];
  // Recheck a bounded batch of earlier hits once per new stage rule. Only use
  // cached titles for preselection; fetch fresh public status and verify uploader.
  const batches = [ids];
  if (config.stage && !cursor.rechecked) {
    const filter = config.stage;
    const prior = await prisma.$queryRaw<{videoId:string; title:string}[]>`SELECT videoId, json_extract(payload,'$.title') AS title
      FROM PersonCollectionItem WHERE personId=${personId} AND status='cleared'
      AND json_extract(payload,'$.publishedAt') >= ${iso(startOfDay(config.since))}
      ORDER BY actionAt DESC`;
    const extra = prior.filter(row => row.title && possibleShows(filter, row.title).length &&
      /^[\w-]{11}$/.test(row.videoId) && !ids.includes(row.videoId)).slice(0, 50).map(row => row.videoId);
    if (extra.length) batches.unshift(extra);
  }
  const candidates: Candidate[] = [];
  for (const batch of batches) {
    if (!batch.length) continue;
    const cached = batch !== ids;
    const { items = [] } = await youtubeRequest<{ items?: (YouTubeVideo & {status?: {privacyStatus:string; embeddable:boolean}})[] }>("videos", {
      part: cached ? "snippet,contentDetails,status" : "snippet,contentDetails", id: batch.join(","),
    });
    const videos = items.filter(video => batch.includes(video.id) &&
      (!cached || (video.status?.privacyStatus === "public" && video.status.embeddable)));
    if (!cached) {
      for (const video of videos) recordPageTimestamp(video.id, video.snippet.publishedAt);
    }
    candidates.push(...await classifyVideos(config, videos, name, cached ? startOfDay(config.since) : cursor.from, until));
  }
  const pageDates = [...pageTimestamps.values()].sort((a, b) => a - b);
  const pageMedian = pageDates.length ? pageDates[Math.floor(pageDates.length / 2)] : undefined;
  const boundary = pageDates.length >= 10 ? pageMedian : (cursor.boundary ?? pageMedian);
  const windowScanned = (cursor.windowScanned ?? 0) + pageItems.length;
  const continuing = hasMore(cursor);
  let next: Cursor;
  const doneCursor = (): Cursor => fixedRangeComplete(config, runUntil)
    ? { from: startOfDay(config.since) }
    : { from: Math.max(startOfDay(config.since), runUntil - 24 * hour) };
  if (page.nextPageToken) {
    next = { from: cursor.from, until, runUntil, token: page.nextPageToken, windowScanned, boundary };
  } else if (windowScanned >= SEARCH_WINDOW_CAP && boundary !== undefined && boundary > cursor.from && boundary < until) {
    const nextUntil = Math.min(until - 1000, boundary + 1000);
    next = nextUntil > cursor.from
      ? { from: cursor.from, until: nextUntil, runUntil, windowScanned: 0 }
      : doneCursor();
  } else {
    next = doneCursor();
  }
  next.pages = continuing ? (cursor.pages ?? 0) + 1 : 1;
  // For searches started before counters existed, label exactly which pages are counted.
  if (continuing) next.countFrom = cursor.scanned == null ? next.pages : cursor.countFrom;
  next.scanned = (continuing ? cursor.scanned ?? 0 : 0) + pageItems.length;
  next.added = continuing ? cursor.added ?? 0 : 0;
  next.rechecked = !!config.stage;
  return { next, candidates, runUntil };
}

async function searchYtDlpStep(config: CollectionConfig, cursor: Cursor, name: string, personId: string) {
  const targets = broadcastChannelTargets(config.stage!.shows);
  const index = cursor.ytdlp?.index ?? 0;
  const runUntil = cursor.runUntil ?? cursor.until ?? initialUpperBound(config);
  const continuing = hasMore(cursor);
  let scanned = 0;
  let candidates: Candidate[] = [];

  if (index < targets.length) {
    const known = await prisma.$queryRaw<{ videoId: string }[]>`SELECT videoId FROM PersonCollectionItem
      WHERE personId=${personId} AND status IN ('saved','ignored','duplicate')`;
    const skipIds = new Set(known.map(row => row.videoId));
    const result = await searchBroadcastChannelWithYtDlp({
      config,
      name,
      target: targets[index],
      from: cursor.from,
      until: runUntil,
      skipIds,
    });
    scanned = result.scanned;
    candidates = result.candidates;
  }

  const next: Cursor = index + 1 < targets.length
    ? { from: cursor.from, runUntil, ytdlp: { index: index + 1, total: targets.length } }
    : fixedRangeComplete(config, runUntil)
      ? { from: startOfDay(config.since) }
      : { from: Math.max(startOfDay(config.since), runUntil - 24 * hour) };
  next.pages = continuing ? (cursor.pages ?? 0) + 1 : 1;
  if (continuing) next.countFrom = cursor.scanned == null ? next.pages : cursor.countFrom;
  next.scanned = (continuing ? cursor.scanned ?? 0 : 0) + scanned;
  next.added = continuing ? cursor.added ?? 0 : 0;
  next.rechecked = true;
  return {
    next,
    candidates,
    runUntil,
    source: "ytdlp" as const,
    channelProgress: { done: Math.min(index + 1, targets.length), total: targets.length },
  };
}

async function classifyVideos(config: CollectionConfig, videos: YouTubeVideo[], name: string, from: number, until: number) {
  const stages = config.stage ? await matchBroadcasts(config.stage, videos) : null;
  const candidates: Candidate[] = [];
  for (const video of videos) {
    const { title, description, publishedAt, channelTitle, liveBroadcastContent } = video.snippet;
    const date = Date.parse(publishedAt);
    if (!Number.isFinite(date) || date < from || date >= until ||
        liveBroadcastContent === "upcoming" || liveBroadcastContent === "live") continue;
    const stage = stages?.get(video.id);
    if (stages && !stage) continue;
    const match = classify(config, title, description ?? "", name, !!stage);
    if (match === "skip") continue;
    candidates.push({
      stage, stageFilter: config.stage, id: video.id, title: title.slice(0, 300), channel: channelTitle, publishedAt: iso(date),
      duration: durationSeconds(video.contentDetails?.duration ?? ""),
      reason: config.reviewOnly ? "승인 후 등록" : match === "review" ? "인물 확인 필요" :
        config.stage && !config.stage.tracks && !hasPerformanceTitle(title) ? "무대 여부 확인 필요" : "",
    });
  }
  return candidates;
}

async function loadExistingStates(tx: Tx, ids: string[]) {
  const alreadySaved = new Set<string>();
  const activeDownload = new Set<string>();
  if (!ids.length) return { alreadySaved, activeDownload };

  const idFilters = ids.map(id => ({ sourceUrl: { contains: id } }));
  const jobFilters = ids.map(id => ({ url: { contains: id } }));
  const [medias, jobs, prevSaved] = await Promise.all([
    tx.media.findMany({ where: { OR: idFilters }, select: { sourceUrl: true } }),
    tx.downloadJob.findMany({ where: { status: { in: ["QUEUED", "RUNNING"] }, OR: jobFilters }, select: { url: true } }),
    tx.$queryRaw<{ videoId: string }[]>`SELECT DISTINCT videoId FROM PersonCollectionItem WHERE status='saved' AND videoId IN (${Prisma.join(ids)})`,
  ]);
  for (const row of medias) {
    const vid = row.sourceUrl ? getYouTubeVideoId(row.sourceUrl) : null;
    if (vid) alreadySaved.add(vid);
  }
  for (const row of jobs) {
    const vid = getYouTubeVideoId(row.url);
    if (vid) activeDownload.add(vid);
  }
  for (const row of prevSaved) alreadySaved.add(row.videoId);
  return { alreadySaved, activeDownload };
}

async function exists(tx: Tx, id: string) {
  const { alreadySaved, activeDownload } = await loadExistingStates(tx, [id]);
  return alreadySaved.has(id) || activeDownload.has(id);
}

class RoleRevokedError extends Error {}

async function addLink(tx: Tx, video: Candidate, personId: string, userId: string) {
  await tx.media.create({ data: {
    title: video.title, type: "VIDEO", filePath: "", userId, personId,
    memo: video.stage ? "음악방송 · " + video.stage : null,
    sourceUrl: "https://www.youtube.com/watch?v=" + video.id,
    thumbnailPath: "https://i.ytimg.com/vi/" + video.id + "/hqdefault.jpg",
    recordedAt: new Date(video.publishedAt), durationSec: video.duration || null,
  } });
}

export async function decideCandidate(personId: string, videoId: string, approve: boolean, userId: string) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [item] = await tx.$queryRaw<{payload: string}[]>`
      SELECT payload FROM PersonCollectionItem WHERE personId=${personId} AND videoId=${videoId} AND status='review' AND ${matchesRule}`;
    if (!item) return "missing";
    const duplicate = approve && await exists(tx, videoId);
    const status = !approve ? "ignored" : duplicate ? "duplicate" : "saved";
    if (status === "saved") await addLink(tx, JSON.parse(item.payload), personId, userId);
    await tx.$executeRaw`UPDATE PersonCollectionItem SET status=${status},actionAt=${iso()},payload=''
      WHERE personId=${personId} AND videoId=${videoId}`;
    return status;
  });
}

export async function runCollection(personId: string, force = false) {
  await ensureTables();
  const lease = randomUUID();
  const now = iso();
  const claimed = await prisma.$executeRaw`UPDATE PersonCollectionRule SET lease=${lease},leaseUntil=${iso(Date.now() + 120_000)}
    WHERE personId=${personId} AND nextAt IS NOT NULL AND (nextAt<=${now} OR ${force ? 1 : 0}=1)
    AND (leaseUntil IS NULL OR leaseUntil<=${now})`;
  if (!claimed) return false;
  const [rule] = await prisma.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId} AND lease=${lease}`;
  if (!rule) return false;
  let config: CollectionConfig | null = null;
  let cursor: Cursor = { from: 0 };
  try {
    config = JSON.parse(rule.config) as CollectionConfig;
    const previous: Cursor = JSON.parse(rule.cursor);
    cursor = previous;
    const owner = await prisma.user.findUnique({ where: { id: rule.ownerId }, select: { role: true } });
    if (owner?.role !== "ADMIN") {
      await prisma.$executeRaw`UPDATE PersonCollectionRule SET nextAt=NULL,lease=NULL,leaseUntil=NULL,
        config=${JSON.stringify({ ...config, enabled: false })},note='관리자 권한 변경으로 중지됨' WHERE lease=${lease}`;
      return false;
    }
    const person = await prisma.person.findUnique({ where: { id: personId }, select: { name: true } });
    if (!person) return false;
    const query = collectionQuery(config, person.name);
    const aliasQuery = query === config.query ? undefined : query;
    // Page tokens belong to one query. Re-scan legacy rules once when their
    // default aliases expand, including completed and currently paused rules.
    if (previous.aliasQuery !== aliasQuery || (config.stage && previous.filterVersion !== 2)) {
      cursor = { from: startOfDay(config.since), aliasQuery };
    }
    const canYtDlp = Boolean(config.stage);
    const quotaBefore = (await discoveryQuota()).youtube;
    let step:
      | { next: Cursor; candidates: Candidate[]; runUntil: number; source: "api"; channelProgress: null }
      | { next: Cursor; candidates: Candidate[]; runUntil: number; source: "ytdlp"; channelProgress: { done: number; total: number } };
    if (canYtDlp && (cursor.ytdlp != null || !quotaBefore.available)) {
      step = await searchYtDlpStep(config, cursor, person.name, personId);
    } else {
      try {
        const apiResult = await searchPage(config, cursor, person.name, personId);
        step = { ...apiResult, source: "api", channelProgress: null };
      } catch (error) {
        const quotaBlockedNow = error instanceof DiscoveryQuotaError
          || (error instanceof DiscoveryError && !(await discoveryQuota()).youtube.available);
        if (quotaBlockedNow && canYtDlp) {
          step = await searchYtDlpStep(config, cursor, person.name, personId);
        } else {
          throw error;
        }
      }
    }
    let next = step.next;
    const found = step.candidates;
    next.aliasQuery = aliasQuery;
    // The daily overlap may include items already registered, dismissed or awaiting review.
    const seen = found.length && config.format && config.format !== "all"
      ? await prisma.$queryRaw<{ videoId: string }[]>`SELECT videoId FROM PersonCollectionItem
          WHERE personId=${personId} AND status NOT IN ('cleared','released')
            AND (status!='review' OR ${matchesRule}) AND videoId IN (${Prisma.join(found.map(item => item.id))})`
      : [];
    const quotaAvailableAfter = step.source === "api" && hasMore(next) ? (await discoveryQuota()).youtube.available : true;
    const switchedToYtDlp = step.source === "api" && hasMore(next) && !quotaAvailableAfter && canYtDlp;
    const apiExhausted = step.source === "api" && hasMore(next) && !quotaAvailableAfter && !canYtDlp;
    if (switchedToYtDlp) {
      const targets = broadcastChannelTargets(config.stage!.shows);
      next = {
        from: next.from,
        runUntil: next.runUntil ?? next.until ?? Date.now(),
        ytdlp: { index: 0, total: targets.length },
        pages: next.pages,
        scanned: next.scanned,
        added: next.added,
        countFrom: next.countFrom,
        rechecked: next.rechecked,
        aliasQuery,
      };
    }
    const candidates = await filterCollectionFormat(found.filter(item => !seen.some(row => row.videoId === item.id)), config.format);
    const currentConfig = config;
    await prisma.$transaction(async tx => {
      // A pause or edit while fetching invalidates this lease before any link is saved.
      if (!await tx.$executeRaw`UPDATE PersonCollectionRule SET leaseUntil=NULL WHERE personId=${personId} AND lease=${lease}`) return;
      const admin = await tx.user.findUnique({ where: { id: rule.ownerId }, select: { role: true } });
      if (admin?.role !== "ADMIN") throw new RoleRevokedError();
      const [today] = await tx.$queryRaw<{n: bigint}[]>`SELECT COUNT(*) AS n FROM PersonCollectionItem
        WHERE personId=${personId} AND status='saved' AND actionAt>=${iso(startOfDay(koreanDay()))}`;
      let added = 0, waiting = 0;
      const released = await tx.$queryRaw<{videoId: string}[]>`SELECT videoId FROM PersonCollectionItem
        WHERE personId=${personId} AND status='released'`;
      const reviewAgain = new Set(released.map(row => row.videoId));
      const { alreadySaved, activeDownload } = await loadExistingStates(tx, candidates.map(item => item.id));
      for (const video of candidates) {
        if (activeDownload.has(video.id)) continue;
        if (reviewAgain.has(video.id)) video.reason = "제외 해제 · 재검토";
        if (Number(today.n) + added >= currentConfig.limit && !video.reason) video.reason = "일일 자동 등록 수 초과";
        const inserted = await tx.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
          VALUES(${personId},${video.id},'review',${JSON.stringify(video)},${iso()})
          ON CONFLICT(personId,videoId) DO UPDATE SET status='review',payload=excluded.payload,actionAt=excluded.actionAt
          WHERE PersonCollectionItem.status IN ('cleared','released')
             OR (PersonCollectionItem.status='review' AND NOT ${matchesRule})`;
        if (!inserted) continue;
        const duplicate = alreadySaved.has(video.id);
        if (!duplicate && video.reason) { waiting++; continue; }
        if (!duplicate) { await addLink(tx, video, personId, rule.ownerId); added++; alreadySaved.add(video.id); }
        await tx.$executeRaw`UPDATE PersonCollectionItem SET status=${duplicate ? "duplicate" : "saved"},payload=''
          WHERE personId=${personId} AND videoId=${video.id}`;
      }
      if (next.added != null) next.added += added;
      const completedFixedRange = !hasMore(next) && !apiExhausted && fixedRangeComplete(currentConfig, step.runUntil);
      const doneSuffix = completedFixedRange ? " · 지정 기간 검색 완료 (자동 중지)" : " · 확인 완료";
      const note = step.source === "ytdlp"
        ? `yt-dlp 채널 조회 (${step.channelProgress.done}/${step.channelProgress.total}) · 등록 ${added}개 · 검토 ${waiting}개` +
          (hasMore(next) ? " · 다음 채널 대기 중" : doneSuffix)
        : switchedToYtDlp
          ? `최근 페이지 등록 ${added}개 · 검토 ${waiting}개 · 일일 한도 도달 · yt-dlp 채널 조회 전환 대기 중`
          : "최근 페이지 등록 " + added + "개 · 검토 " + waiting + "개" +
            (apiExhausted ? " · 일일 한도 초기화 후 자동 재개" : hasMore(next) ? " · 다음 페이지 대기 중" : doneSuffix);
      const nextAt = apiExhausted ? nextQuotaReset() : Date.now() + (hasMore(next) ? pageDelay : currentConfig.interval * hour);
      const updatedConfig = completedFixedRange ? JSON.stringify({ ...currentConfig, enabled: false }) : rule.config;
      await tx.$executeRaw`UPDATE PersonCollectionRule SET config=${updatedConfig},cursor=${JSON.stringify({ ...next, filterVersion: 2 })},note=${note},lastAt=${iso()},
        nextAt=${completedFixedRange ? null : iso(nextAt)},lease=NULL,leaseUntil=NULL WHERE lease=${lease}`;
    }, { timeout: 20000 });
  } catch (error) {
    if (error instanceof RoleRevokedError && config) {
      await prisma.$executeRaw`UPDATE PersonCollectionRule SET nextAt=NULL,lease=NULL,leaseUntil=NULL,
        config=${JSON.stringify({ ...config, enabled: false })},note='관리자 권한 변경으로 중지됨' WHERE lease=${lease}`.catch(() => {});
      return false;
    }
    // Do not advance the time window on a failed request.
    const expired = error instanceof DiscoveryError && error.status === 410;
    const quota = error instanceof DiscoveryQuotaError || error instanceof DiscoveryError || (config?.stage && !(await discoveryQuota()).youtube.available)
      ? (await discoveryQuota()).youtube
      : null;
    const exhausted = quota && quota.limit > 0 && !quota.available;
    const errCode = (error as NodeJS.ErrnoException | null)?.code;
    const note = exhausted
      ? (config?.stage
          ? (errCode === "ENOENT"
              ? "YouTube 검색 일일 한도 초과 · yt-dlp를 찾을 수 없어 한도 초기화 후 자동 재개"
              : "YouTube 검색 일일 한도 초과 · yt-dlp 채널 조회 실패로 한도 초기화 후 재시도")
          : "YouTube 검색 일일 한도 초기화 후 자동 재개")
      : error instanceof DiscoveryError || error instanceof DiscoveryQuotaError
        ? error.message
        : "수집 실패 · 다음 확인 때 재시도합니다.";
    await prisma.$executeRaw`UPDATE PersonCollectionRule SET note=${note},lease=NULL,leaseUntil=NULL,
      cursor=${expired ? JSON.stringify({from:cursor.from, until:cursor.until, runUntil:cursor.runUntil, filterVersion: 2, aliasQuery:cursor.aliasQuery, rechecked:cursor.rechecked}) : rule.cursor},
      nextAt=${iso(exhausted ? nextQuotaReset() : Date.now() + (expired ? 60_000 : hour))} WHERE lease=${lease}`.catch(() => {});
  }
  return true;
}

const runtime = globalThis as typeof globalThis & {
  personCollectionTimer?: NodeJS.Timeout;
  collectionWorker?: typeof runCollection;
  collectionSchedule?: (delay: number) => void;
};
export function startPersonCollection(wake = false) {
  runtime.collectionWorker = runCollection;
  if (runtime.personCollectionTimer && runtime.collectionSchedule) {
    if (wake) runtime.collectionSchedule(0);
    return;
  }
  // Replace the old fixed-interval timer on a development server reload.
  let running = false;
  let requested = false;
  const schedule = (delay: number) => {
    if (running) { requested = true; return; }
    clearTimeout(runtime.personCollectionTimer);
    runtime.personCollectionTimer = setTimeout(tick, delay);
    runtime.personCollectionTimer.unref();
  };
  const tick = async () => {
    running = true;
    let delay = 60_000;
    try {
      await ensureTables();
      const now = iso();
      const due = await prisma.$queryRaw<{personId:string}[]>`SELECT personId FROM PersonCollectionRule
        WHERE nextAt<=${now} AND (leaseUntil IS NULL OR leaseUntil<=${now}) ORDER BY nextAt LIMIT 10`;
      for (const row of due) {
        try {
          await runtime.collectionWorker!(row.personId);
        } catch (err) {
          console.error("[person-collection] worker error:", row.personId, err);
        }
      }
      const [first] = await prisma.$queryRaw<{at: string | null}[]>`SELECT MIN(
        CASE WHEN leaseUntil>nextAt THEN leaseUntil ELSE nextAt END
      ) AS at FROM PersonCollectionRule WHERE nextAt IS NOT NULL`;
      if (first?.at) delay = Math.min(delay, Math.max(100, Date.parse(first.at) - Date.now()));
    } catch {
      console.error("인물 자동 수집 대기열을 확인하지 못했습니다.");
    } finally {
      running = false;
      schedule(requested ? 0 : delay);
      requested = false;
    }
  };
  runtime.collectionSchedule = schedule;
  schedule(wake ? 0 : 1000);
}
