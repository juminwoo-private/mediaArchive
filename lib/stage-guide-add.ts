import { kickQueue, type JobOptions } from "@/lib/download-queue";
import { fallbackTitleFromUrl } from "@/lib/external-media";
import { fetchQuickLinkMetadata, fetchYouTubeChaptersFast, youtubeFallbackThumbnail } from "@/lib/external-metadata";
import { createMediaWithRelations, findDuplicateMedia } from "@/lib/media-db";
import { saveChaptersIfUntouched, type ChapterInput } from "@/lib/media-markers";
import { getYouTubeVideoId } from "@/lib/media-url";
import { musicShows, showIds, type ShowId } from "@/lib/person-collection-shared";
import { prisma } from "@/lib/prisma";
import { guideEvidenceUrl, stageSong, validStageDate } from "@/lib/stage-guide";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export const MAX_BULK_STAGE_ADD = 20;
const LINK_CONCURRENCY = 4;

export type StageAddMode = "download" | "link";

export type StageAddTarget = {
  url: string;
  show: ShowId;
  date: string;
  song: string;
};

export type StageAddItemStatus =
  | "added"
  | "queued"
  | "duplicate"
  | "already_queued"
  | "invalid"
  | "failed";

export type StageAddItemResult = {
  url: string;
  status: StageAddItemStatus;
  mediaId?: string;
  jobId?: string;
  error?: string;
};

export type StageAddSummary = {
  mode: StageAddMode;
  added: number;
  queued: number;
  skipped: number;
  failed: number;
  results: StageAddItemResult[];
};

export type ActiveQueueLookup = {
  urls: Set<string>;
  videoIds: Set<string>;
};

export type StageAddDeps = {
  findDuplicateMedia: typeof findDuplicateMedia;
  createMediaWithRelations: typeof createMediaWithRelations;
  findActiveQueueUrls: () => Promise<string[]>;
  createDownloadJob: (data: {
    url: string;
    quality: string;
    options: string;
    title: string | null;
    thumbnailUrl: string | null;
    userId: string | null;
  }) => Promise<{ id: string }>;
  kickQueue: typeof kickQueue;
  fetchQuickLinkMetadata: typeof fetchQuickLinkMetadata;
  fetchYouTubeChaptersFast: typeof fetchYouTubeChaptersFast;
  saveChaptersIfUntouched: typeof saveChaptersIfUntouched;
};

const defaultDeps: StageAddDeps = {
  findDuplicateMedia,
  createMediaWithRelations,
  async findActiveQueueUrls() {
    const jobs = await prisma.downloadJob.findMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      select: { url: true },
    });
    return jobs.map(job => job.url);
  },
  createDownloadJob(data) {
    return prisma.downloadJob.create({ data, select: { id: true } });
  },
  kickQueue,
  fetchQuickLinkMetadata,
  fetchYouTubeChaptersFast,
  saveChaptersIfUntouched,
};

/** 도감의 archivedStageMetadata/archivedAppearance가 방송사·곡·방송일을 정확히 인식하도록 메모를 구성한다. */
export function buildStageMemo(show: ShowId, song: string, date: string): string {
  return `음악방송 · ${musicShows[show]} · ${song}\n방송일: ${date}`;
}

export function buildFallbackStageTitle(personName: string, song: string, show: ShowId, date: string): string {
  return `${personName} - ${song} (${musicShows[show]} ${date})`;
}

export function buildActiveQueueLookup(urls: readonly string[]): ActiveQueueLookup {
  const urlSet = new Set<string>();
  const videoIdSet = new Set<string>();
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    urlSet.add(trimmed);
    const id = getYouTubeVideoId(trimmed);
    if (id) videoIdSet.add(id);
  }
  return { urls: urlSet, videoIds: videoIdSet };
}

export function isUrlInActiveQueue(
  url: string,
  lookup: { urls: ReadonlySet<string>; videoIds: ReadonlySet<string> },
): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (lookup.urls.has(trimmed)) return true;
  const id = getYouTubeVideoId(trimmed);
  return Boolean(id && lookup.videoIds.has(id));
}

function targetDedupKey(url: string): string {
  const trimmed = url.trim();
  const id = getYouTubeVideoId(trimmed);
  return id ? `yt:${id}` : `url:${trimmed}`;
}

// Stage actions share one leased server. Serialize check-and-create for each
// video across action calls and module reloads.
const stageAddHost = globalThis as typeof globalThis & { archiveStageAdds?: Map<string, Promise<unknown>> };
const stageAdds = stageAddHost.archiveStageAdds ??= new Map<string, Promise<unknown>>();

async function withStageAddLock<T>(url: string, add: () => Promise<T>): Promise<T> {
  const key = targetDedupKey(url);
  const previous = stageAdds.get(key) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(add);
  stageAdds.set(key, pending);

  try {
    return await pending;
  } finally {
    if (stageAdds.get(key) === pending) stageAdds.delete(key);
  }
}

async function addSingleStageLink(params: {
  person: { id: string; name: string };
  userId: string | null;
  url: string;
  show: ShowId;
  date: string;
  song: string;
  d: StageAddDeps;
}): Promise<StageAddItemResult> {
  const { person, userId, url, show, date, song, d } = params;
  const videoId = getYouTubeVideoId(url);
  const quickMeta = await d.fetchQuickLinkMetadata(url).catch(() => null);
  const fallbackTitle = buildFallbackStageTitle(person.name, song, show, date);
  const genericFallback = fallbackTitleFromUrl(url);
  const fetchedTitle = quickMeta?.title?.trim();
  const finalTitle = fetchedTitle && fetchedTitle !== genericFallback ? fetchedTitle : fallbackTitle;

  const rawThumb = quickMeta?.thumbnailUrl ?? (videoId ? youtubeFallbackThumbnail(videoId) : null);
  let finalThumbnail: string | null = null;
  if (rawThumb) {
    const thumbCheck = validateExternalMediaUrl(rawThumb, { httpsOnly: true });
    if (thumbCheck.ok) finalThumbnail = thumbCheck.url;
  }

  const finalDuration = quickMeta?.durationSec ?? null;
  const media = await d.createMediaWithRelations({
    title: finalTitle.slice(0, 300),
    filePath: "",
    thumbnailPath: finalThumbnail,
    sourceUrl: url,
    memo: buildStageMemo(show, song, date),
    recordedAt: date,
    personName: person.name,
    tagsString: "",
    userId,
    durationSec: finalDuration,
    width: null,
    height: null,
    fileSize: null,
  });

  const chapters: ChapterInput[] | undefined = quickMeta?.chapters;
  if (chapters && chapters.length > 0) {
    await d.saveChaptersIfUntouched(media.id, chapters).catch(() => {});
  } else if (videoId) {
    void d.fetchYouTubeChaptersFast(url, finalDuration)
      .then(list => (list.length > 0 ? d.saveChaptersIfUntouched(media.id, list) : undefined))
      .catch(() => {});
  }

  return { url, status: "added", mediaId: media.id };
}

export async function addMissingStagesToArchive(params: {
  person: { id: string; name: string };
  userId: string | null;
  mode: StageAddMode;
  targets: readonly StageAddTarget[];
  deps?: Partial<StageAddDeps>;
}): Promise<StageAddSummary> {
  const { person, userId, mode, targets, deps } = params;
  const d: StageAddDeps = { ...defaultDeps, ...deps };

  const uniqueTargets: StageAddTarget[] = [];
  const seenBatchKeys = new Set<string>();
  for (const target of targets) {
    const rawUrl = typeof target.url === "string" ? target.url.trim() : "";
    const key = rawUrl ? targetDedupKey(rawUrl) : `invalid:${uniqueTargets.length}`;
    if (seenBatchKeys.has(key)) continue;
    seenBatchKeys.add(key);
    uniqueTargets.push(target);
    if (uniqueTargets.length >= MAX_BULK_STAGE_ADD) break;
  }

  const results: StageAddItemResult[] = new Array(uniqueTargets.length);
  const work: { index: number; url: string; show: ShowId; date: string; song: string }[] = [];

  for (let i = 0; i < uniqueTargets.length; i += 1) {
    const target = uniqueTargets[i];
    const evidenceUrl = guideEvidenceUrl(target.url);
    const urlCheck = evidenceUrl ? validateExternalMediaUrl(evidenceUrl, { httpsOnly: true }) : null;
    const cleanSong = stageSong(target.song);

    if (!urlCheck || !urlCheck.ok || !showIds.includes(target.show) || !validStageDate(target.date) || !cleanSong) {
      results[i] = { url: String(target.url ?? ""), status: "invalid", error: "유효하지 않은 무대 정보입니다." };
      continue;
    }

    work.push({ index: i, url: urlCheck.url, show: target.show, date: target.date, song: cleanSong });
  }

  let cursor = 0;
  const concurrency = mode === "link" ? LINK_CONCURRENCY : 1;
  const workers = Array.from({ length: Math.min(concurrency, work.length) }, async () => {
    while (cursor < work.length) {
      const { index, url, show, date, song } = work[cursor++];
      try {
        results[index] = await withStageAddLock(url, async (): Promise<StageAddItemResult> => {
          // A completing download creates its media before leaving the active queue.
          const activeLookup = buildActiveQueueLookup(await d.findActiveQueueUrls());
          if (await d.findDuplicateMedia(url)) return { url, status: "duplicate" };
          if (isUrlInActiveQueue(url, activeLookup)) return { url, status: "already_queued" };

          if (mode === "link") {
            return addSingleStageLink({ person, userId, url, show, date, song, d });
          }

          const options: JobOptions = {
            personName: person.name,
            memo: buildStageMemo(show, song, date),
            recordedAt: date,
            subtitles: false,
          };
          const videoId = getYouTubeVideoId(url);
          const job = await d.createDownloadJob({
            url,
            quality: "best",
            options: JSON.stringify(options),
            title: buildFallbackStageTitle(person.name, song, show, date).slice(0, 300),
            thumbnailUrl: videoId ? youtubeFallbackThumbnail(videoId) : null,
            userId,
          });
          return { url, status: "queued", jobId: job.id };
        });
      } catch (error) {
        results[index] = {
          url,
          status: "failed",
          error: error instanceof Error ? error.message : mode === "link" ? "링크 등록 실패" : "다운로드 대기열 등록 실패",
        };
      }
    }
  });
  await Promise.all(workers);

  let added = 0;
  let queued = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of results) {
    if (item.status === "added") added += 1;
    else if (item.status === "queued") queued += 1;
    else if (item.status === "duplicate" || item.status === "already_queued") skipped += 1;
    else failed += 1;
  }

  if (queued > 0) {
    d.kickQueue();
  }

  return { mode, added, queued, skipped, failed, results };
}
