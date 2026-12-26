// 백그라운드 다운로드 대기열 (서버 전용)
// 작업은 DownloadJob 테이블에 저장되고, 서버 프로세스 안에서 한 번에 하나씩 처리한다.
// 브라우저 창을 닫아도 계속 진행되며, 서버가 재시작되면 중단된 작업을 다시 대기 상태로 돌린다.
import { prisma } from "@/lib/prisma";
import { DownloadCanceledError, downloadMedia, type DownloadStage } from "@/lib/downloader";
import { createMediaWithRelations, findDuplicateMedia, replaceMediaFile } from "@/lib/media-db";
import { deleteMediaFiles, resolveMediaPath } from "@/lib/media-files";
import { assertDownloadStorage, downloadDirectory, DownloadStorageFullError, getDownloadStorageStatus, InsufficientStorageError, StorageUnavailableError, STORAGE_OFFLINE_HINT } from "@/lib/media-storage";
import { saveChapters } from "@/lib/media-markers";
import { probeMediaInfo } from "@/lib/media-probe";
import { sameVideoUrl } from "@/lib/media-url";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { prewarmDownloadedCover } from "@/lib/generate-media-cover";

export type JobStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELED";

export interface JobOptions {
  personName?: string;
  tagsString?: string;
  memo?: string;
  recordedAt?: string | null;
  subtitles?: boolean;
  /** 다시 받기: 새 영상을 만들지 않고 이 영상의 파일을 바꾼다 (DownloadJob.options에 담아 DB 변경 없음) */
  replaceMediaId?: string;
}

// 진행률을 DB에 너무 자주 쓰지 않도록 최소 간격을 둔다
const PROGRESS_WRITE_INTERVAL_MS = 1000;
// 저장 공간이 부족하거나 NAS에 닿지 않을 때 다시 확인하는 간격
const STORAGE_RETRY_MS = 60_000;

export const activeRedownloadWhere = (id: string) => ({
  status: { in: ["QUEUED", "RUNNING"] },
  OR: [{ mediaId: id }, { options: JSON.stringify({ replaceMediaId: id }) }],
});

/** 이미 대기·진행 중인 같은 URL(유튜브 영상 ID 포함) 다운로드 작업이 있으면 반환한다 */
export async function findActiveDownloadByUrl(url: string) {
  const same = sameVideoUrl(url);
  const candidates = await prisma.downloadJob.findMany({
    where: { status: { in: ["QUEUED", "RUNNING"] }, url: same.where },
    select: { id: true, status: true, title: true, url: true, userId: true, mediaId: true },
  });
  return candidates.find(job => same.matches(job.url)) ?? null;
}

interface QueueState {
  running: boolean;
  rerun?: boolean;
  rerunCheckStorage?: boolean;
  recovered: boolean;
  /** 일시정지: 지금 받는 작업은 끝까지 받고 다음 작업을 시작하지 않는다 (메모리에만 두어 서버 재시작 시 풀림) */
  paused: boolean;
  controllers: Map<string, AbortController>;
  estimatedSizes?: Set<string>;
  stages?: Map<string, DownloadStage>;
  /** 저장소 때문에 기다리는 이유 */
  storageProblem?: string | null;
  storageRetry?: ReturnType<typeof setTimeout>;
  storageRequirement?: { jobId: string; dir: string; bytes: number };
}

// 개발 서버 핫 리로드에도 대기열 상태가 하나로 유지되도록 globalThis에 보관
const globalQueue = globalThis as unknown as { __downloadQueue?: QueueState };
const state: QueueState = globalQueue.__downloadQueue ??= { running: false, recovered: false, paused: false, controllers: new Map() };
state.paused ??= false; // 핫 리로드 전에 만들어진 상태에는 paused가 없다
const estimatedSizes = state.estimatedSizes ??= new Set<string>();
const stages = state.stages ??= new Map<string, DownloadStage>();
export const isEstimatedDownloadSize = (jobId: string) => estimatedSizes.has(jobId);
export const getDownloadStage = (jobId: string): DownloadStage | null => stages.get(jobId) ?? null;

export function isQueuePaused(): boolean {
  return state.paused;
}

/** 저장소 때문에 대기 중이면 그 이유 */
export function queueStorageProblem(): string | null {
  return state.storageProblem ?? null;
}

/** 작업을 실패시키지 않고 대기열에 둔 채 잠시 뒤 다시 시도한다 (같은 작업을 곧바로 다시 집어 헛돌지 않게 루프를 빠져나온다) */
function waitForStorage(problem: string) {
  state.storageProblem = problem;
  state.storageRetry ??= setTimeout(() => {
    state.storageRetry = undefined;
    kickQueue();
  }, STORAGE_RETRY_MS);
  state.storageRetry.unref();
}

/** 대기열을 멈추거나 다시 시작한다 */
export function setQueuePaused(paused: boolean): void {
  state.paused = paused;
  if (!paused) kickQueue(true);
}

/** 대기 중인 작업을 맨 앞으로: 대기열은 추가 시각 순이므로 가장 이른 대기 작업보다 앞선 시각으로 바꾼다 */
export async function moveJobToFront(jobId: string): Promise<boolean> {
  const job = await prisma.downloadJob.findUnique({ where: { id: jobId } });
  if (job?.status !== "QUEUED") return false;
  const first = await prisma.downloadJob.findFirst({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" } });
  if (first && first.id !== jobId) {
    await prisma.downloadJob.update({ where: { id: jobId }, data: { createdAt: new Date(first.createdAt.getTime() - 1) } });
  }
  if (state.storageRetry && state.storageRequirement?.jobId !== jobId) {
    kickQueue(true);
  }
  return true;
}

/** 대기열 처리를 시작한다 (이미 처리 중이면 현재 주기 종료 직후 다시 확인하도록 표시) */
export function kickQueue(checkStorageNow = false): void {
  if (state.paused || (state.storageRetry && !checkStorageNow)) return;
  if (state.running) {
    state.rerun = true;
    if (checkStorageNow) state.rerunCheckStorage = true;
    return;
  }
  clearTimeout(state.storageRetry);
  state.storageRetry = undefined;
  state.rerun = false;
  state.rerunCheckStorage = false;
  state.running = true;
  processQueue()
    .catch(err => console.error("[queue] stopped by error:", err))
    .finally(() => {
      state.running = false;
      if (state.rerun && !state.paused) {
        const recheck = Boolean(state.rerunCheckStorage);
        state.rerun = false;
        state.rerunCheckStorage = false;
        kickQueue(recheck);
      }
    });
}

async function processQueue() {
  if (!state.recovered) {
    // 서버가 꺼지면서 중단된 작업을 다시 대기시킨다
    await prisma.downloadJob.updateMany({ where: { status: "RUNNING" }, data: { status: "QUEUED", progress: 0 } });
    state.recovered = true;
  }
  while (!state.paused) {
    const job = await prisma.downloadJob.findFirst({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" } });
    if (!job) {
      state.storageProblem = null;
      state.storageRequirement = undefined;
      return;
    }
    const dir = await downloadDirectory();
    const requirement = state.storageRequirement;
    const bytes = requirement?.jobId === job.id && requirement.dir === dir ? requirement.bytes : 0;
    try {
      await assertDownloadStorage(dir, bytes);
    } catch (error) {
      if (error instanceof StorageUnavailableError) return waitForStorage(`저장 폴더에 연결할 수 없습니다. ${STORAGE_OFFLINE_HINT}.`);
      if (error instanceof InsufficientStorageError) return waitForStorage(error.message);
      throw error;
    }
    state.storageProblem = null;
    state.storageRequirement = undefined;
    if (state.paused) return;
    await runJob(job.id, dir);
    if (state.storageProblem) return;
  }
}

async function runJob(jobId: string, directory: string) {
  const claimed = await prisma.downloadJob.updateMany({ where: { id: jobId, status: "QUEUED" }, data: { status: "RUNNING", progress: 0, error: null } });
  if (!claimed.count) return;
  const job = await prisma.downloadJob.findUniqueOrThrow({ where: { id: jobId } });
  const options: JobOptions = JSON.parse(job.options || "{}");
  const controller = new AbortController();
  state.controllers.set(jobId, controller);
  stages.set(jobId, "downloading");

  let lastWrite = 0;
  let lastStage: DownloadStage = "downloading";
  const onStage = (stage: DownloadStage) => {
    stages.set(jobId, stage);
    if (stage !== lastStage) {
      lastStage = stage;
      if (stage === "transferring") lastWrite = 0;
    }
  };
  const onProgress = (progress: number, totalBytes?: number, estimated?: boolean) => {
    const now = Date.now();
    if (now - lastWrite < PROGRESS_WRITE_INTERVAL_MS && progress < 100 && !(lastStage === "transferring" && progress === 0)) return;
    lastWrite = now;
    if (totalBytes) {
      if (estimated) estimatedSizes.add(jobId);
      else estimatedSizes.delete(jobId);
    }
    prisma.downloadJob
      .updateMany({ where: { id: jobId, status: "RUNNING" }, data: { progress, ...(totalBytes ? { totalBytes } : {}) } })
      .catch(() => {});
  };

  let publishedCleanup: { filePath: string | null; thumbnailPath: string | null } | null = null;
  try {
    if ((await prisma.downloadJob.findUnique({ where: { id: jobId }, select: { status: true } }))?.status !== "RUNNING") return;
    if (options.replaceMediaId) {
      // 다시 받기: 받는 동안 영상이 지워졌으면 실패로 남긴다
      const existing = await prisma.media.findUnique({ where: { id: options.replaceMediaId } });
      if (!existing || existing.deletedAt) throw new Error("다시 받을 영상이 삭제되었습니다.");
      const currentSource = validateExternalMediaUrl(existing.sourceUrl);
      const queuedSource = validateExternalMediaUrl(job.url);
      if (!currentSource.ok || !queuedSource.ok || currentSource.url !== queuedSource.url) {
        throw new Error("대기 중 원본 주소가 변경되었습니다. 현재 주소로 다시 받아 주세요.");
      }
      const result = await downloadMedia(currentSource.url, job.quality, { directory, onProgress, onStage, signal: controller.signal, subtitles: options.subtitles });
      if (!result.filePath) throw new Error("다운로드한 파일을 찾을 수 없습니다.");
      stages.set(jobId, "finalizing");
      const media = await replaceMediaFile(existing, result, controller.signal);
      await prisma.downloadJob.update({ where: { id: jobId }, data: { status: "DONE", progress: 100, mediaId: media.id, title: media.title } });
      void prewarmDownloadedCover(media);
      return;
    }

    const duplicate = await findDuplicateMedia(job.url);
    if (duplicate) throw new Error(duplicate.isHidden ? "이 링크는 추가할 수 없습니다." : `이미 등록된 링크입니다. (제목: ${duplicate.title})`);

    const result = await downloadMedia(job.url, job.quality, {
      directory,
      onProgress,
      onStage,
      signal: controller.signal,
      subtitles: options.subtitles,
    });
    if (!result.filePath) throw new Error("다운로드한 파일을 찾을 수 없습니다.");
    stages.set(jobId, "finalizing");
    publishedCleanup = { filePath: result.filePath, thumbnailPath: result.thumbnailPath || null };

    // 길이·해상도를 모르는 경우(일부 사이트)와 파일 크기는 저장된 파일에서 확인
    const probed = await probeMediaInfo(resolveMediaPath(result.filePath));
    const userExists = job.userId
      ? await prisma.user.findUnique({ where: { id: job.userId }, select: { id: true } })
      : null;

    if (controller.signal.aborted) {
      deleteMediaFiles(publishedCleanup);
      publishedCleanup = null;
      throw new DownloadCanceledError();
    }
    const media = await createMediaWithRelations({
      title: result.title,
      filePath: result.filePath,
      thumbnailPath: result.thumbnailPath || null,
      sourceUrl: job.url,
      memo: options.memo,
      recordedAt: options.recordedAt,
      personName: options.personName,
      tagsString: options.tagsString,
      userId: userExists ? job.userId : null,
      durationSec: result.durationSec ?? probed.durationSec,
      width: result.width ?? probed.width,
      height: result.height ?? probed.height,
      fileSize: probed.fileSize,
    });
    publishedCleanup = null;
    if (result.chapters?.length) await saveChapters(media.id, result.chapters);

    await prisma.downloadJob.update({
      where: { id: jobId },
      data: { status: "DONE", progress: 100, mediaId: media.id, title: media.title },
    });
    void prewarmDownloadedCover(media);
  } catch (error) {
    if (publishedCleanup) {
      try { deleteMediaFiles(publishedCleanup); } catch {}
    }
    const canceled = controller.signal.aborted || error instanceof DownloadCanceledError;
    const storageError = !canceled && (error instanceof StorageUnavailableError || error instanceof InsufficientStorageError || error instanceof DownloadStorageFullError);
    await prisma.downloadJob.update({
      where: { id: jobId },
      data: canceled
        ? { status: "CANCELED", error: null }
        : storageError
          ? { status: "QUEUED", progress: 0, error: null }
          : { status: "FAILED", error: error instanceof Error ? error.message : String(error) },
    }).catch(() => {});
    if (storageError) {
      if (error instanceof InsufficientStorageError) {
        state.storageRequirement = { jobId, dir: error.dir, bytes: error.requiredBytes };
        waitForStorage(error.message);
      } else if (error instanceof DownloadStorageFullError) {
        // 임시 파일을 정리한 직후의 용량을 기준으로 공간 확보를 확인한다.
        const { disk } = await getDownloadStorageStatus(directory, true);
        if (disk && disk.freeBytes < disk.totalBytes) {
          state.storageRequirement = { jobId, dir: directory, bytes: Math.min(disk.totalBytes, disk.freeBytes + 1024 ** 2) };
        }
        waitForStorage(error.message);
      } else {
        waitForStorage(`저장 폴더에 연결할 수 없습니다. ${STORAGE_OFFLINE_HINT}.`);
      }
    }
  } finally {
    stages.delete(jobId);
    estimatedSizes.delete(jobId);
    state.controllers.delete(jobId);
  }
}

/** 대기 중이면 바로 취소, 진행 중이면 프로세스를 종료해 취소한다 */
export async function cancelJob(jobId: string): Promise<boolean> {
  const queued = await prisma.downloadJob.updateMany({ where: { id: jobId, status: "QUEUED" }, data: { status: "CANCELED" } });
  if (queued.count) {
    if (state.storageRequirement?.jobId === jobId) {
      state.storageRequirement = undefined;
      state.storageProblem = null;
      kickQueue(true);
    }
    return true;
  }
  const job = await prisma.downloadJob.findUnique({ where: { id: jobId } });
  if (job?.status !== "RUNNING") return false;
  const controller = state.controllers.get(jobId);
  if (controller) {
    controller.abort();
  } else {
    // 서버 재시작 등으로 실행 정보가 없으면 상태만 정리
    await prisma.downloadJob.updateMany({ where: { id: jobId, status: "RUNNING" }, data: { status: "CANCELED" } });
  }
  return true;
}
