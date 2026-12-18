import { broadcastChannelTargets, hasPerformanceTitle, matchBroadcasts, possibleShows } from "./broadcast-stages";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getYouTubeVideoId } from "@/lib/media-url";
import { DiscoveryError, durationSeconds, youtubeRequest, type YouTubeVideo } from "./discovery";
import { DiscoveryQuotaError, discoveryQuota, nextQuotaReset } from "./discovery-quota";
import {
  classify, excludesChannel, excludesTitle, collectionQuery, endOfDay, koreanDay, startOfDay, searchChanged, trackNames, type Candidate, type CollectionConfig, type CollectionStatus, type Exclusion, type ExclusionReason, type RunReport, type VideoFormat,
} from "./person-collection-shared";
import { searchBroadcastChannelWithYtDlp } from "./ytdlp-collection";
import { evaluateCollectionPreview, type PreviewCandidate } from "./person-collection-preview";

type Tx = Prisma.TransactionClient;
type Cursor = {
  aliasQuery?: string; from: number; until?: number; runUntil?: number; token?: string;
  windowScanned?: number; boundary?: number;
  ytdlp?: { index: number; total: number };
  filterVersion?: number; rechecked?: boolean;
  reportId?: string; reportRetry?: boolean;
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
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "PersonCollectionReport" (
    "id" TEXT NOT NULL PRIMARY KEY, "personId" TEXT NOT NULL REFERENCES "PersonCollectionRule"("personId") ON DELETE CASCADE ON UPDATE CASCADE,
    "updatedAt" TEXT NOT NULL, "payload" TEXT NOT NULL
  )`;
  await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "PersonCollectionReport_person_updated"
    ON "PersonCollectionReport"("personId","updatedAt")`;
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "PersonCollectionExcluded" (
    "reportId" TEXT NOT NULL REFERENCES "PersonCollectionReport"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "reason" TEXT NOT NULL, "videoId" TEXT NOT NULL, "payload" TEXT NOT NULL,
    PRIMARY KEY ("reportId","reason","videoId")
  )`;
}
function ensureTables() {
  return ready ??= createTables().catch(error => { ready = undefined; throw error; });
}

// Legacy workers and restored lists may contain unverified results. Keep them
// recoverable without counting, approving or deduplicating them as current hits.
const matchesRule = Prisma.sql`(coalesce(json_extract(nullif(payload,''),'$.override'),0)=1 OR EXISTS (
  SELECT 1 FROM PersonCollectionRule r WHERE r.personId=PersonCollectionItem.personId
    AND (coalesce(json_extract(r.config,'$.format'),'all')='all'
      OR json_extract(nullif(payload,''),'$.format')=json_extract(r.config,'$.format'))
    AND (json_extract(r.config,'$.stage') IS NULL OR (
      json_extract(nullif(payload,''),'$.stage') IS NOT NULL
      AND json_extract(nullif(payload,''),'$.stageFilter')=json_extract(r.config,'$.stage')))
))`;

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
    let config: CollectionConfig | undefined;
    try {
      config = JSON.parse(rule.config) as CollectionConfig;
      sinceIso = iso(startOfDay(config.since));
      untilIso = config.until ? iso(endOfDay(config.until)) : "";
    } catch {
      // 설정 파싱이 불가능하면 기존 규칙 조건만으로 복원
    }
    const rows = await tx.$queryRaw<{ videoId: string; payload: string }[]>`
      SELECT videoId, payload FROM PersonCollectionItem WHERE personId=${personId} AND status='cleared' AND ${matchesRule}`;
    const validIds = rows
      .filter(row => {
        try {
          const data = JSON.parse(row.payload) as Partial<Candidate>;
          if (data.override) return true;
          if (sinceIso && typeof data.publishedAt === "string" && data.publishedAt < sinceIso) return false;
          if (untilIso && typeof data.publishedAt === "string" && data.publishedAt >= untilIso) return false;
          if (config && typeof data.title === "string" && excludesTitle(config, data.title)) return false;
          if (config && typeof data.channel === "string" && excludesChannel(config, data.channel)) return false;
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
    await interruptReport(tx, personId, JSON.parse(rule.cursor), "제외 해제로 기준일부터 다시 검색");
    const cursor = JSON.stringify({ from: startOfDay(config.since) });
    const note = config.enabled ? "기준일부터 다시 검색 대기 중" : "일시 정지됨 · 재개 시 기준일부터 다시 검색";
    await tx.$executeRaw`UPDATE PersonCollectionRule SET cursor=${cursor},lease=NULL,leaseUntil=NULL,
      nextAt=${config.enabled ? iso() : null},note=${note} WHERE personId=${personId}`;
    return true;
  });
}

export async function collectionStatus(personId: string, reviewQuery = "", reviewChannel = "", reviewReason = "", reviewPage = 0, reportPage = 0): Promise<CollectionStatus> {
  await ensureTables();
  const review = Prisma.sql`FROM PersonCollectionItem WHERE personId=${personId} AND status='review' AND ${matchesRule}`;
  const filtered = Prisma.sql`${review}
    AND (${reviewQuery}='' OR instr(lower(json_extract(payload,'$.title')),lower(${reviewQuery}))>0
      OR instr(lower(json_extract(payload,'$.channel')),lower(${reviewQuery}))>0)
    AND (${reviewChannel}='' OR json_extract(payload,'$.channel')=${reviewChannel})
    AND (${reviewReason}='' OR json_extract(payload,'$.reason')=${reviewReason})`;
  const { rule, snapshot, pending, counts, channels, reasons, reports, matches, page, historyPage, reportCount } = await prisma.$transaction(async tx => {
    const rule = (await tx.$queryRaw<Rule[]>`SELECT * FROM PersonCollectionRule WHERE personId=${personId}`)[0];
    const counts = await tx.$queryRaw<{status: string; total: bigint}[]>`
      SELECT status, COUNT(*) AS total FROM PersonCollectionItem WHERE personId=${personId}
        AND (status NOT IN ('review','cleared') OR ${matchesRule}) GROUP BY status`;
    const [{ total }] = await tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${filtered}`;
    const matches = Number(total);
    const page = Math.min(reviewPage, Math.max(0, Math.ceil(matches / 30) - 1));
    const [reportTotal] = await tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total FROM PersonCollectionReport WHERE personId=${personId}`;
    const reportCount = Number(reportTotal.total);
    const historyPage = Math.min(reportPage, Math.max(0, Math.ceil(reportCount / 30) - 1));
    return {
      rule, counts, matches, page, reportCount, historyPage, snapshot: await reviewSnapshot(tx, personId),
      pending: await tx.$queryRaw<{payload: string}[]>`SELECT payload ${filtered} ORDER BY actionAt DESC,videoId LIMIT 30 OFFSET ${page * 30}`,
      channels: await tx.$queryRaw<{value: string}[]>`SELECT DISTINCT json_extract(payload,'$.channel') AS value ${review} ORDER BY value`,
      reasons: await tx.$queryRaw<{value: string}[]>`SELECT DISTINCT json_extract(payload,'$.reason') AS value ${review} ORDER BY value`,
      reports: await tx.$queryRaw<{payload: string}[]>`SELECT payload FROM PersonCollectionReport WHERE personId=${personId}
        ORDER BY updatedAt DESC,id LIMIT 30 OFFSET ${historyPage * 30}`,
    };
  });
  const cursor: Partial<Cursor> = rule ? JSON.parse(rule.cursor) : {};
  const { used, limit, available } = (await discoveryQuota()).youtube;
  const count = (status: string) => Number(counts.find(row => row.status === status)?.total ?? 0);
  return {
    config: rule ? { format: "all", ...JSON.parse(rule.config) } : null, note: rule?.note ?? "",
    lastAt: rule?.lastAt ?? null, nextAt: rule?.nextAt ?? null,
    running: Boolean(rule?.leaseUntil && rule.leaseUntil > iso()),
    pending: pending.map(row => JSON.parse(row.payload)), ...snapshot,
    cleared: count("cleared"), ignored: count("ignored"), reviewQuery, reviewChannel, reviewReason,
    reviewPage: page, reviewMatches: matches, channels: channels.map(row => row.value).filter(Boolean),
    reasons: reasons.map(row => row.value).filter(Boolean), reports: reports.map(row => JSON.parse(row.payload)),
    reportPage: historyPage, reportCount,
    progress: { countFrom: cursor.countFrom, pages: cursor.pages ?? 0, scanned: cursor.scanned ?? null, added: cursor.added ?? null, more: hasMore(cursor) },
    quota: { used, limit, available },
    registered: count("saved"), configured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
  };
}

export async function excludedVideos(personId: string, reportId: string, reason: ExclusionReason, page: number) {
  await ensureTables();
  const rows = await prisma.$queryRaw<{ payload: string; recoverable: bigint }[]>`
    SELECT e.payload, (i.status IS NULL OR i.status IN ('cleared','released','ignored')) AS recoverable
    FROM PersonCollectionExcluded e JOIN PersonCollectionReport r ON e.reportId=r.id
    LEFT JOIN PersonCollectionItem i ON i.personId=r.personId AND i.videoId=e.videoId
    WHERE r.personId=${personId} AND e.reportId=${reportId} AND e.reason=${reason}
    ORDER BY e.videoId LIMIT 31 OFFSET ${page * 30}`;
  return {
    more: rows.length > 30,
    videos: rows.slice(0, 30).map(row => {
      const video: Candidate = JSON.parse(row.payload);
      return { ...video, recoverable: Boolean(row.recoverable && video.publishedAt &&
        !["duplicate", "pending", "downloading", "live", "unavailable"].includes(reason)) };
    }),
  };
}

export async function recoverExcluded(personId: string, reportId: string, reason: ExclusionReason, videoId: string) {
  if (["duplicate", "pending", "downloading", "live", "unavailable"].includes(reason)) return false;
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [item] = await tx.$queryRaw<{payload: string}[]>`SELECT e.payload FROM PersonCollectionExcluded e
      JOIN PersonCollectionReport r ON r.id=e.reportId
      WHERE r.personId=${personId} AND e.reportId=${reportId} AND e.reason=${reason} AND e.videoId=${videoId}`;
    if (!item) return false;
    const video: Candidate = JSON.parse(item.payload);
    if (!Number.isFinite(Date.parse(video.publishedAt)) || await exists(tx, videoId)) return false;
    const payload = JSON.stringify({ ...video, override: true, reason: "제외 해제 · 재검토" });
    return Boolean(await tx.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
      VALUES(${personId},${videoId},'review',${payload},${iso()})
      ON CONFLICT(personId,videoId) DO UPDATE SET status='review',payload=excluded.payload,actionAt=excluded.actionAt
      WHERE PersonCollectionItem.status IN ('cleared','released','ignored')`);
  });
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
    if (reset) {
      if (old) await interruptReport(tx, personId, JSON.parse(old.cursor), "검색 설정 변경");
      await tx.$executeRaw`DELETE FROM PersonCollectionItem WHERE personId=${personId} AND status='review'`;
    }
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

export async function filterCollectionFormat(items: Candidate[], format: CollectionConfig["format"], excluded?: Exclusion[]) {
  if (!format || format === "all") return items;
  const result: Candidate[] = [];
  for (let i = 0; i < items.length; i += 4) {
    const batch = items.slice(i, i + 4);
    const types = await Promise.all(batch.map(detectFormat));
    for (const [index, item] of batch.entries()) {
      const type = types[index];
      if (type === format) result.push({ ...item, format: type });
      else excluded?.push({ reason: type === "unknown" ? "unknownFormat" : type, video: { ...item, format: type } });
    }
  }
  return result;
}

function collectionSearchParams(config: CollectionConfig, name: string, from: number, until: number) {
  const params: Record<string, string> = {
    part: "snippet", type: "video", order: "date", q: collectionQuery(config, name), maxResults: "50",
    publishedAfter: iso(from - 1000), publishedBefore: iso(until),
    regionCode: "KR", relevanceLanguage: "ko", videoEmbeddable: "true",
  };
  if (config.stage) {
    const songs = trackNames(config.stage.tracks);
    if (songs.length === 1) params.q += " " + songs[0];
  }
  if (config.format === "shorts") params.videoDuration = "short";
  return params;
}

async function searchPage(config: CollectionConfig, cursor: Cursor, name: string, personId: string) {
  // Freeze the upper bound across pages, including when the server restarts.
  const until = cursor.until ?? initialUpperBound(config);
  const runUntil = cursor.runUntil ?? until;
  const params = collectionSearchParams(config, name, cursor.from, until);
  if (cursor.token) params.pageToken = cursor.token;
  const page = await youtubeRequest<{ items?: {id: {videoId?: string}; snippet?: {publishedAt?: string; title?: string; channelTitle?: string}}[]; nextPageToken?: string }>("search", params);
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
    const prior = await prisma.$queryRaw<{videoId:string; title:string}[]>`SELECT videoId, json_extract(nullif(payload,''),'$.title') AS title
      FROM PersonCollectionItem WHERE personId=${personId} AND status='cleared'
      AND json_extract(nullif(payload,''),'$.publishedAt') >= ${iso(startOfDay(config.since))}
      ORDER BY actionAt DESC`;
    const extra = prior.filter(row => row.title && possibleShows(filter, row.title).length &&
      /^[\w-]{11}$/.test(row.videoId) && !ids.includes(row.videoId)).slice(0, 50).map(row => row.videoId);
    if (extra.length) batches.unshift(extra);
  }
  const excluded: Exclusion[] = [];
  const observed = new Set<string>();
  for (const item of pageItems) {
    const id = item.id?.videoId;
    if (!id || !/^[\w-]{11}$/.test(id)) { excluded.push({ reason: "unavailable" }); continue; }
    if (observed.has(id)) excluded.push({ reason: "duplicate", video: snippetCandidate(id, item.snippet) });
    observed.add(id);
  }
  const snippets = new Map(pageItems.map(item => [item.id?.videoId, item.snippet]));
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
    const returned = new Set(videos.map(video => video.id));
    for (const id of batch) {
      if (!returned.has(id)) excluded.push({ reason: "unavailable", video: snippetCandidate(id, snippets.get(id)) });
    }
    candidates.push(...await classifyVideos(config, videos, name, cached ? startOfDay(config.since) : cursor.from, until, excluded));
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
  return { next, candidates, runUntil, excluded };
}

async function searchYtDlpStep(config: CollectionConfig, cursor: Cursor, name: string, personId: string) {
  const targets = broadcastChannelTargets(config.stage!.shows);
  const index = cursor.ytdlp?.index ?? 0;
  const runUntil = cursor.runUntil ?? cursor.until ?? initialUpperBound(config);
  const continuing = hasMore(cursor);
  let scanned = 0;
  let candidates: Candidate[] = [];
  let excluded: Exclusion[] = [];

  if (index < targets.length) {
    const known = await prisma.$queryRaw<{ videoId: string; status: string }[]>`SELECT videoId, status FROM PersonCollectionItem
      WHERE personId=${personId} AND status IN ('saved','ignored','duplicate')`;
    const skipIds = new Map(known.map(row => [row.videoId, row.status === "ignored" ? "ignored" : "duplicate"] as const));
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
    excluded = result.excluded ?? [];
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
    excluded,
    channelProgress: { done: Math.min(index + 1, targets.length), total: targets.length },
  };
}

function snippetCandidate(id: string, snippet?: { title?: string; channelTitle?: string; publishedAt?: string }): Candidate {
  return {
    id, title: snippet?.title?.slice(0, 300) || id, channel: snippet?.channelTitle ?? "",
    publishedAt: snippet?.publishedAt ?? "", duration: 0, reason: "",
  };
}

async function classifyVideos(config: CollectionConfig, videos: YouTubeVideo[], name: string, from: number, until: number, excluded: Exclusion[]) {
  const stages = config.stage ? await matchBroadcasts(config.stage, videos) : null;
  const candidates: Candidate[] = [];
  for (const video of videos) {
    const { title, description, publishedAt, channelTitle, liveBroadcastContent } = video.snippet;
    const date = Date.parse(publishedAt);
    const stage = stages?.get(video.id);
    const candidate: Candidate = {
      ...snippetCandidate(video.id, video.snippet), stage, stageFilter: config.stage,
      duration: durationSeconds(video.contentDetails?.duration ?? ""),
    };
    const match = classify(config, title, description ?? "", name, !!stage);
    let reason: ExclusionReason | undefined;
    if (!Number.isFinite(date) || date < from || date >= until) reason = "date";
    else if (liveBroadcastContent === "upcoming" || liveBroadcastContent === "live") reason = "live";
    else if (excludesChannel(config, channelTitle)) reason = "channel";
    else if (excludesTitle(config, title)) reason = "keyword";
    else if (stages && !stage) reason = "stage";
    else if (match === "skip") reason = "mismatch";
    if (reason) { excluded.push({ reason, video: candidate }); continue; }
    candidate.publishedAt = iso(date);
    candidate.reason = config.reviewOnly ? "승인 후 등록" : match === "review" ? "인물 확인 필요" :
      config.stage && !config.stage.tracks && !hasPerformanceTitle(title) ? "무대 여부 확인 필요" : "";
    candidates.push(candidate);
  }
  return candidates;
}

async function loadExistingStates(tx: Tx, ids: string[], hasCollectionItems = true) {
  const alreadySaved = new Set<string>();
  const activeDownload = new Set<string>();
  if (!ids.length) return { alreadySaved, activeDownload };

  const idFilters = ids.map(id => ({ sourceUrl: { contains: id } }));
  const jobFilters = ids.map(id => ({ url: { contains: id } }));
  const [medias, jobs, prevSaved] = await Promise.all([
    tx.media.findMany({ where: { OR: idFilters }, select: { sourceUrl: true } }),
    tx.downloadJob.findMany({ where: { status: { in: ["QUEUED", "RUNNING"] }, OR: jobFilters }, select: { url: true } }),
    hasCollectionItems ? tx.$queryRaw<{ videoId: string }[]>`SELECT DISTINCT videoId FROM PersonCollectionItem WHERE status='saved' AND videoId IN (${Prisma.join(ids)})` : [],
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

export async function previewCollection(personId: string, name: string, config: CollectionConfig) {
  const now = Date.now();
  return prisma.$transaction(async tx => {
    const tables = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='table'
      AND name IN ('PersonCollectionRule', 'PersonCollectionItem', 'PersonCollectionExcluded', 'PersonCollectionReport')`;
    if (tables.length !== 4) {
      return evaluateCollectionPreview(config, name, [], { alreadySaved: new Set(), activeDownload: new Set(), addedToday: 0 }, now);
    }

    const [saved] = await tx.$queryRaw<{ config: string }[]>`SELECT config FROM PersonCollectionRule WHERE personId=${personId}`;
    const clearsPending = !saved || searchChanged(JSON.parse(saved.config) as CollectionConfig, config);
    type CachedRow = { videoId: string; payload: string; status?: string; reason?: ExclusionReason };
    const items = await tx.$queryRaw<CachedRow[]>`SELECT videoId, status, payload FROM PersonCollectionItem
      WHERE personId=${personId} AND payload!='' ORDER BY actionAt DESC, videoId LIMIT 50`;
    const history = await tx.$queryRaw<CachedRow[]>`SELECT e.videoId, e.reason, e.payload
      FROM PersonCollectionExcluded e JOIN (
        SELECT id, updatedAt FROM PersonCollectionReport WHERE personId=${personId}
        ORDER BY updatedAt DESC, id DESC LIMIT 10
      ) r ON r.id=e.reportId
      ORDER BY r.updatedAt DESC, e.videoId, e.reason LIMIT 100`;
    const videos = new Map<string, PreviewCandidate>();
    for (const { videoId, payload, reason } of [...items, ...history]) {
      if (!/^[\w-]{11}$/.test(videoId) || videos.has(videoId)) continue;
      try {
        const { title, channel, publishedAt, duration, format, stage }: Candidate = JSON.parse(payload);
        if (typeof title !== "string" || !title) continue;
        videos.set(videoId, {
          video: {
            id: videoId, title, channel: typeof channel === "string" ? channel : "",
            publishedAt: typeof publishedAt === "string" ? publishedAt : "",
            duration: Number.isFinite(duration) ? duration : 0, format,
            stage: typeof stage === "string" ? stage : undefined, reason: "",
          },
          reportReason: reason,
        });
      } catch { /* A historical report can lack recoverable metadata. */ }
    }
    const ids = [...videos.keys()];
    const [today] = await tx.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM PersonCollectionItem
      WHERE personId=${personId} AND status='saved' AND actionAt>=${iso(startOfDay(koreanDay(now)))}`;
    const existing = await loadExistingStates(tx, ids);
    if (ids.length) {
      const statuses = await tx.$queryRaw<{ videoId: string; status: string }[]>`SELECT videoId, status FROM PersonCollectionItem
        WHERE personId=${personId} AND videoId IN (${Prisma.join(ids)})`;
      for (const { videoId, status } of statuses) {
        const entry = videos.get(videoId);
        if (entry && !(status === "review" && clearsPending)) entry.status = status;
      }
    }
    const candidates = [...videos.values()].sort((a, b) => b.video.publishedAt.localeCompare(a.video.publishedAt) || a.video.id.localeCompare(b.video.id));
    return evaluateCollectionPreview(config, name, candidates, { ...existing, addedToday: Number(today.n) }, now);
  });
}

export async function previewLiveCollection(personId: string, name: string, config: CollectionConfig) {
  const cached = await previewCollection(personId, name, config);
  if (cached.scanned) throw new DiscoveryError("이전 수집 후보가 있습니다. 수집 조건 미리 테스트를 다시 눌러 주세요.", 409);
  const now = Date.now();
  const from = startOfDay(config.since);
  const until = initialUpperBound(config, now);
  const params = collectionSearchParams(config, name, from, until);
  const page = await youtubeRequest<{ items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; publishedAt?: string } }[] }>("search", params);
  const snippets = new Map<string, NonNullable<typeof page.items>[number]["snippet"]>();
  for (const item of (page.items ?? []).slice(0, 50)) {
    const id = item.id?.videoId;
    if (id && /^[\w-]{11}$/.test(id)) snippets.set(id, item.snippet);
  }
  const ids = [...snippets.keys()];
  if (!ids.length) return cached;
  const details = await youtubeRequest<{ items?: (YouTubeVideo & { status?: { privacyStatus?: string; embeddable?: boolean } })[] }>("videos", {
    part: "snippet,contentDetails,status", id: ids.join(","),
  });
  const available = new Map((details.items ?? [])
    .filter(video => snippets.has(video.id) && video.status?.privacyStatus === "public" && video.status.embeddable && video.snippet)
    .map(video => [video.id, video]));
  const stages = config.stage ? await matchBroadcasts(config.stage, [...available.values()]) : undefined;
  const candidates: PreviewCandidate[] = ids.map(id => {
    const video = available.get(id);
    if (!video) return { video: snippetCandidate(id, snippets.get(id)), reportReason: "unavailable" };
    const live = video.snippet.liveBroadcastContent;
    return {
      video: {
        ...snippetCandidate(id, video.snippet), stage: stages?.get(id),
        duration: durationSeconds(video.contentDetails?.duration ?? ""),
      },
      description: video.snippet.description,
      ...(stages && { stageVerified: stages.has(id) }),
      ...((live === "upcoming" || live === "live") && { reportReason: "live" }),
    };
  });
  return prisma.$transaction(async tx => {
    const [collectionTable] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master
      WHERE type='table' AND name='PersonCollectionItem'`;
    const existing = await loadExistingStates(tx, ids, Boolean(collectionTable));
    if (collectionTable) {
      const statuses = await tx.$queryRaw<{ videoId: string; status: string }[]>`SELECT videoId, status FROM PersonCollectionItem
        WHERE personId=${personId} AND videoId IN (${Prisma.join(ids)})`;
      const statusById = new Map(statuses.map(row => [row.videoId, row.status]));
      for (const candidate of candidates) candidate.status = statusById.get(candidate.video.id);
    }
    return evaluateCollectionPreview(config, name, candidates, { ...existing, addedToday: cached.addedToday }, now);
  });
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

export async function decideCandidates(personId: string, ids: string[], approve: boolean, userId: string) {
  await ensureTables();
  const outcomes = await prisma.$transaction(async tx => {
    const items = await tx.$queryRaw<{videoId: string; payload: string}[]>`
      SELECT videoId,payload FROM PersonCollectionItem WHERE personId=${personId}
      AND videoId IN (${Prisma.join(ids)}) AND status='review' AND ${matchesRule}`;
    const { alreadySaved, activeDownload } = approve
      ? await loadExistingStates(tx, items.map(item => item.videoId))
      : { alreadySaved: new Set<string>(), activeDownload: new Set<string>() };
    const result = { saved: 0, ignored: 0, duplicate: 0, missing: ids.length - items.length, undoToken: "" };
    const actionAt = iso();
    const undoToken = approve ? "" : randomUUID();
    const [rule] = approve ? [] : await tx.$queryRaw<{ config: string }[]>`SELECT config FROM PersonCollectionRule WHERE personId=${personId}`;
    for (const item of items) {
      const duplicate = alreadySaved.has(item.videoId) || activeDownload.has(item.videoId);
      const status = !approve ? "ignored" : duplicate ? "duplicate" : "saved";
      const payload = JSON.parse(item.payload) as Candidate;
      if (status === "saved") await addLink(tx, payload, personId, userId);
      await tx.$executeRaw`UPDATE PersonCollectionItem SET status=${status},actionAt=${actionAt},
        payload=${approve ? "" : JSON.stringify({ ...payload, undoToken, undoConfig: rule?.config })}
        WHERE personId=${personId} AND videoId=${item.videoId}`;
      result[status]++;
    }
    if (result.ignored) result.undoToken = undoToken;
    return result;
  }, { timeout: 20000 });
  if (outcomes.saved > 0) {
    void import("./web-push").then(m => m.triggerWebPushDigestsForArtist(personId, "artist-new")).catch(() => {});
  }
  return outcomes;
}

export async function decideCandidate(personId: string, videoId: string, approve: boolean, userId: string) {
  const outcome = await decideCandidates(personId, [videoId], approve, userId);
  return outcome.saved ? "saved" : outcome.ignored ? "ignored" : outcome.duplicate ? "duplicate" : "missing";
}

export async function undoIgnored(personId: string, token: string) {
  await ensureTables();
  return prisma.$transaction(async tx => {
    const [rule] = await tx.$queryRaw<{ config: string }[]>`SELECT config FROM PersonCollectionRule WHERE personId=${personId}`;
    const [receipt] = await tx.$queryRaw<{ config: string }[]>`SELECT json_extract(payload,'$.undoConfig') AS config
      FROM PersonCollectionItem WHERE personId=${personId} AND status='ignored'
      AND json_extract(nullif(payload,''),'$.undoToken')=${token} LIMIT 1`;
    if (!rule || !receipt?.config || searchChanged(JSON.parse(receipt.config), JSON.parse(rule.config))) return 0;
    return tx.$executeRaw`UPDATE PersonCollectionItem SET status='review',actionAt=${iso()},
      payload=json_remove(payload,'$.undoToken','$.undoConfig')
      WHERE personId=${personId} AND status='ignored' AND json_extract(nullif(payload,''),'$.undoToken')=${token}
        AND ${matchesRule}`;
  });
}

async function updateReport(tx: Tx, personId: string, reportId: string, startedAt: string, state: RunReport["state"],
  note: string, scanned = 0, added = 0, waiting = 0, excluded: Exclusion[] = []) {
  const [old] = await tx.$queryRaw<{payload: string}[]>`SELECT payload FROM PersonCollectionReport WHERE id=${reportId}`;
  const report: RunReport = old ? JSON.parse(old.payload) : {
    id: reportId, startedAt, updatedAt: startedAt, state, note, scanned: 0, added: 0, waiting: 0, exclusions: {},
  };
  Object.assign(report, { state, note, updatedAt: iso(), scanned: report.scanned + scanned,
    added: report.added + added, waiting: report.waiting + waiting });
  const videos = new Map<string, { reason: ExclusionReason; video: Candidate }>();
  for (const entry of excluded) {
    report.exclusions[entry.reason] = (report.exclusions[entry.reason] ?? 0) + 1;
    if (entry.video) videos.set(entry.reason + ":" + entry.video.id, { reason: entry.reason, video: entry.video });
  }
  await tx.$executeRaw`INSERT INTO PersonCollectionReport(id,personId,updatedAt,payload)
    VALUES(${reportId},${personId},${report.updatedAt},${JSON.stringify(report)})
    ON CONFLICT(id) DO UPDATE SET updatedAt=excluded.updatedAt,payload=excluded.payload`;
  const entries = [...videos.values()];
  for (let i = 0; i < entries.length; i += 100) {
    const values = entries.slice(i, i + 100).map(({ reason, video }) => Prisma.sql`(${reportId},${reason},${video.id},${JSON.stringify(video)})`);
    await tx.$executeRaw`INSERT INTO PersonCollectionExcluded(reportId,reason,videoId,payload) VALUES ${Prisma.join(values)}
      ON CONFLICT(reportId,reason,videoId) DO UPDATE SET payload=excluded.payload
      WHERE json_extract(PersonCollectionExcluded.payload,'$.publishedAt')='' AND json_extract(excluded.payload,'$.publishedAt')!=''`;
  }
}

async function interruptReport(tx: Tx, personId: string, cursor: Cursor, note: string) {
  if (cursor.reportId && (hasMore(cursor) || cursor.reportRetry)) {
    await updateReport(tx, personId, cursor.reportId, iso(), "interrupted", note);
  }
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
  let reportId: string = randomUUID();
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
      cursor = { from: startOfDay(config.since), aliasQuery, filterVersion: 2 };
    }
    reportId = (hasMore(cursor) || cursor.reportRetry) && cursor.reportId ? cursor.reportId : reportId;
    const canYtDlp = Boolean(config.stage);
    const quotaBefore = (await discoveryQuota()).youtube;
    let step:
      | { next: Cursor; candidates: Candidate[]; excluded: Exclusion[]; runUntil: number; source: "api"; channelProgress: null }
      | { next: Cursor; candidates: Candidate[]; excluded: Exclusion[]; runUntil: number; source: "ytdlp"; channelProgress: { done: number; total: number } };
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
      ? await prisma.$queryRaw<{ videoId: string; status: string }[]>`SELECT videoId,status FROM PersonCollectionItem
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
    next.reportId = reportId;
    const exclusions = step.excluded;
    const seenById = new Map(seen.map(row => [row.videoId, row.status]));
    const statusReason = (status: string | undefined): ExclusionReason =>
      status === "ignored" ? "ignored" : status === "review" ? "pending" : "duplicate";
    const unchecked = found.filter(video => {
      const status = seenById.get(video.id);
      if (status) exclusions.push({ reason: statusReason(status), video });
      return !status;
    });
    const candidates = await filterCollectionFormat(unchecked, config.format, exclusions);
    const currentConfig = config;
    let autoAdded = 0;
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
        if (activeDownload.has(video.id)) { exclusions.push({ reason: "downloading", video }); continue; }
        if (reviewAgain.has(video.id)) video.reason = "제외 해제 · 재검토";
        if (Number(today.n) + added >= currentConfig.limit && !video.reason) video.reason = "일일 자동 등록 수 초과";
        const inserted = await tx.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
          VALUES(${personId},${video.id},'review',${JSON.stringify(video)},${iso()})
          ON CONFLICT(personId,videoId) DO UPDATE SET status='review',payload=excluded.payload,actionAt=excluded.actionAt
          WHERE PersonCollectionItem.status IN ('cleared','released')
             OR (PersonCollectionItem.status='review' AND NOT ${matchesRule})`;
        if (!inserted) {
          const [existing] = await tx.$queryRaw<{status: string}[]>`SELECT status FROM PersonCollectionItem
            WHERE personId=${personId} AND videoId=${video.id}`;
          exclusions.push({ reason: statusReason(existing?.status), video });
          continue;
        }
        const duplicate = alreadySaved.has(video.id);
        if (duplicate) exclusions.push({ reason: "duplicate", video });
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
      const stepScanned = (step.next.scanned ?? 0) - (hasMore(cursor) ? cursor.scanned ?? 0 : 0);
      await updateReport(tx, personId, reportId, now, apiExhausted ? "retry" : hasMore(next) ? "running" : "completed",
        note, stepScanned, added, waiting, exclusions);
      const updatedConfig = completedFixedRange ? JSON.stringify({ ...currentConfig, enabled: false }) : rule.config;
      await tx.$executeRaw`UPDATE PersonCollectionRule SET config=${updatedConfig},cursor=${JSON.stringify({ ...next, filterVersion: 2 })},note=${note},lastAt=${iso()},
        nextAt=${completedFixedRange ? null : iso(nextAt)},lease=NULL,leaseUntil=NULL WHERE lease=${lease}`;
      autoAdded = added;
    }, { timeout: 20000 });
    if (autoAdded > 0) {
      void import("./web-push").then(m => m.triggerWebPushDigestsForArtist(personId, "artist-new")).catch(() => {});
    }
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
    await prisma.$transaction(async tx => {
      const retryCursor = expired
        ? { from:cursor.from, until:cursor.until, runUntil:cursor.runUntil, filterVersion: 2, aliasQuery:cursor.aliasQuery,
            rechecked:cursor.rechecked, pages:cursor.pages, scanned:cursor.scanned, added:cursor.added, reportId, reportRetry: true }
        : { ...cursor, reportId, reportRetry: true };
      const changed = await tx.$executeRaw`UPDATE PersonCollectionRule SET note=${note},lease=NULL,leaseUntil=NULL,
        cursor=${JSON.stringify(retryCursor)},
        nextAt=${iso(exhausted ? nextQuotaReset() : Date.now() + (expired ? 60_000 : hour))} WHERE lease=${lease}`;
      if (changed) await updateReport(tx, personId, reportId, now, "retry", note);
    }).catch(() => {});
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
