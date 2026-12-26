import fs from "node:fs";
import type { Prisma } from "@prisma/client";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { allowedMediaRoots, canonicalMediaPath, isAllowedMediaPath } from "@/lib/allowed-paths";
import { getLinkConversionPlayback, isExternalLinkPath } from "@/lib/external-media";
import { autoSubtitleStatePath, mediaCopyPaths, previewImagePath, resolveMediaPath } from "@/lib/media-files";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { archiveImportedSubtitles } from "@/lib/imported-subtitles";
import { checkSourceAvailable } from "@/lib/source-availability";
import { activeRedownloadWhere } from "@/lib/download-queue";
import { sharesStorage } from "@/lib/media-storage";
import { invalidateTranscodeState } from "@/lib/media-transcode";
import { invalidateAutoSubtitles } from "@/lib/auto-subtitles";

export interface ConvertibleMediaRow {
  id: string;
  filePath: string;
  thumbnailPath: string | null;
  sourceUrl: string | null;
}

export type ConvertToLinkResult =
  | { ok: true; freedBytes: number; remainingFiles: number; media: unknown }
  | { ok: false; status: number; error: string };

function safeCanonicalPath(file: string): string {
  try {
    return canonicalMediaPath(file, true).toLowerCase();
  } catch {
    return path.resolve(resolveMediaPath(file)).toLowerCase();
  }
}

function localFiles(filePath: string) {
  return [resolveMediaPath(filePath), previewImagePath(filePath), ...mediaCopyPaths(filePath), autoSubtitleStatePath(filePath)];
}

/** 요청 단위로만 유지한다. 공유 파일은 소유자가 둘 이상이면 보수적으로 남긴다. */
async function createLinkConversionContext(tx: Prisma.TransactionClient) {
  const rows = await tx.media.findMany({ select: { id: true, filePath: true, thumbnailPath: true } });
  const owners = new Map<string, string | null>();
  for (const row of rows) {
    const files = row.filePath ? localFiles(row.filePath) : [];
    if (row.thumbnailPath && !/^https?:/i.test(row.thumbnailPath)) files.push(resolveMediaPath(row.thumbnailPath));
    for (const file of files) {
      const key = safeCanonicalPath(file);
      owners.set(key, !owners.has(key) || owners.get(key) === row.id ? row.id : null);
    }
  }
  const directories = new Map<string, Map<string, string[]>>();
  return {
    shared(file: string, id: string) {
      const key = safeCanonicalPath(file);
      return owners.has(key) && owners.get(key) !== id;
    },
    async autoSubtitles(video: string) {
      const { dir, name } = path.parse(path.resolve(resolveMediaPath(video)));
      const directoryKey = safeCanonicalPath(dir);
      let subtitles = directories.get(directoryKey);
      if (!subtitles) {
        subtitles = new Map<string, string[]>();
        const entries = await fs.promises.readdir(dir).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return [];
          throw error;
        });
        for (const entry of entries) {
          const match = /^(.+)\.[a-z]{2,3}(?:[-_][a-z0-9]+)*-auto\.vtt$/i.exec(entry);
          if (!match) continue;
          const key = match[1].toLowerCase();
          const group = subtitles.get(key) ?? [];
          group.push(path.join(dir, entry));
          subtitles.set(key, group);
        }
        directories.set(directoryKey, subtitles);
      }
      return subtitles.get(name.toLowerCase()) ?? [];
    },
  };
}

/**
 * 로컬 영상 파일과 파생 파일(720p 사본·미리보기·자동 자막)만 삭제하고
 * 댓글·즐겨찾기·마커·챕터·가사·재생목록·조회수를 유지한 채 링크 스트리밍 모드로 전환한다.
 */
async function prepareConversion(
  media: ConvertibleMediaRow,
  tx: Prisma.TransactionClient,
  context: Awaited<ReturnType<typeof createLinkConversionContext>>,
  roots: readonly string[],
): Promise<Extract<ConvertToLinkResult, { ok: false }> | { cleanup: (keepFiles: boolean) => ConvertToLinkResult }> {
  if (isExternalLinkPath(media.filePath)) {
    return { ok: false, status: 400, error: "이미 링크 재생 전용 영상입니다." };
  }

  if (await tx.downloadJob.findFirst({ where: activeRedownloadWhere(media.id), select: { id: true } })) {
    return { ok: false, status: 409, error: "다운로드가 진행 중입니다. 먼저 취소해 주세요." };
  }

  if (!media.sourceUrl) {
    return { ok: false, status: 400, error: "원본 URL이 없어 링크 재생으로 전환할 수 없습니다." };
  }
  const urlCheck = validateExternalMediaUrl(media.sourceUrl);
  if (!urlCheck.ok) {
    return { ok: false, status: 400, error: urlCheck.error };
  }
  const externalInfo = getLinkConversionPlayback(urlCheck.url);
  if (!externalInfo) {
    return { ok: false, status: 409, error: "외부 사이트에서 실제 재생을 확인할 수 없어 로컬 파일을 보존했습니다." };
  }

  if (!(await isAllowedMediaPath(media.filePath, true, roots))) {
    return { ok: false, status: 403, error: "허용 폴더 밖의 파일은 삭제할 수 없습니다." };
  }
  const videoTargets = [...localFiles(media.filePath), ...await context.autoSubtitles(media.filePath)];
  const hasLocalThumb = Boolean(media.thumbnailPath && !/^https?:/i.test(media.thumbnailPath));
  const switchToYoutubeThumb = externalInfo.kind === "youtube" && hasLocalThumb;
  const thumbTarget = switchToYoutubeThumb && media.thumbnailPath ? resolveMediaPath(media.thumbnailPath) : null;
  const nextThumbnailPath = switchToYoutubeThumb
    ? `https://i.ytimg.com/vi/${externalInfo.videoId}/hqdefault.jpg`
    : undefined;

  for (const file of videoTargets) {
    if (!(await isAllowedMediaPath(file, true, roots))) {
      return { ok: false, status: 403, error: "허용 폴더 밖의 파일은 삭제할 수 없습니다." };
    }
  }
  if (thumbTarget && !(await isAllowedMediaPath(thumbTarget, true, roots))) {
    return { ok: false, status: 403, error: "허용 폴더 밖의 썸네일 파일은 삭제할 수 없습니다." };
  }

  const videoShared = videoTargets.some(file => context.shared(file, media.id));
  if (videoShared) {
    return { ok: false, status: 409, error: "다른 영상이 같은 파일을 사용 중입니다. 파일 경로를 먼저 확인하세요." };
  }
  const deleteThumbFile = thumbTarget && !context.shared(thumbTarget, media.id);
  const retainedThumb = hasLocalThumb && !switchToYoutubeThumb ? safeCanonicalPath(media.thumbnailPath!) : null;
  const files = [...new Set([...videoTargets, ...(deleteThumbFile ? [thumbTarget] : [])])]
    .filter(file => !retainedThumb || safeCanonicalPath(file) !== retainedThumb);
  const existing: { file: string; stat: fs.BigIntStats }[] = [];
  for (const file of files) {
    const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() && !stat.isSymbolicLink()) {
      return { ok: false, status: 409, error: "정리할 경로가 파일이 아닙니다. 파일 경로를 확인하세요." };
    }
    existing.push({ file, stat });
  }

  // DB가 링크 전환을 확정하기 전에는 원본과 파생 파일 모두 건드리지 않는다.
  await archiveImportedSubtitles(media, tx);
  const updated = await tx.media.update({
    where: { id: media.id, filePath: media.filePath, sourceUrl: media.sourceUrl, thumbnailPath: media.thumbnailPath, deletedAt: null },
    data: {
      filePath: "",
      fileSize: null,
      width: null,
      height: null,
      ...(nextThumbnailPath !== undefined ? { thumbnailPath: nextThumbnailPath } : {}),
    },
  }).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") return null;
    throw error;
  });
  if (!updated) return { ok: false, status: 409, error: "영상 정보가 변경되었습니다. 새로고침 후 다시 시도해 주세요." };
  // 다른 PC의 서버와 저장 폴더를 같이 쓰는 중이면 그 서버가 아직 이 파일을 틀 수 있어 지우지 않고 남은 파일로 알린다
  return {
    cleanup: keepFiles => {
      invalidateTranscodeState?.(media.id, media.filePath);
      invalidateAutoSubtitles?.(media.id);
      return { ok: true, media: updated, ...(keepFiles ? { freedBytes: 0, remainingFiles: existing.length } : cleanConvertedFiles(existing)) };
    },
  };
}

function cleanConvertedFiles(existing: { file: string; stat: fs.BigIntStats }[]) {
  let freedBytes = 0;
  let remainingFiles = 0;
  for (const { file, stat } of existing) {
    try {
      const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (!current) continue;
      if (current.ino !== stat.ino || current.dev !== stat.dev || current.ctimeNs !== stat.ctimeNs) {
        remainingFiles++;
        continue;
      }
      fs.unlinkSync(file);
      freedBytes += Number(stat.size);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      remainingFiles++;
      console.warn("[convert-to-link] 로컬 파일 정리 보류", file);
    }
  }
  return { freedBytes, remainingFiles };
}

/** 원본 확인(네트워크)은 DB 트랜잭션 밖에서 먼저 한다. 확인되지 않은 영상은 파일을 건드리지 않고 실패로 돌려준다 */
async function checkSources(items: ConvertibleMediaRow[]): Promise<Map<string, string>> {
  const failures = new Map<string, string>();
  const CONCURRENCY = 3;
  for (let start = 0; start < items.length; start += CONCURRENCY) {
    await Promise.all(items.slice(start, start + CONCURRENCY).map(async media => {
      const info = getLinkConversionPlayback(media.sourceUrl);
      if (!info || isExternalLinkPath(media.filePath)) return; // 주소·상태 오류는 prepareConversion이 알려 준다
      const result = await checkSourceAvailable(info);
      if (!result.ok) failures.set(media.id, result.error);
    }));
  }
  return failures;
}

/** 공유 경로 검사와 링크 전환은 같은 DB 스냅샷에서 수행하고 커밋된 항목만 정리한다. */
export async function convertMediaToLinks(items: ConvertibleMediaRow[]): Promise<ConvertToLinkResult[]> {
  if (!items.length) return [];
  const unavailable = await checkSources(items);
  const [roots, keepFiles] = await Promise.all([allowedMediaRoots(), sharesStorage()]);
  const prepared = await prisma.$transaction(async tx => {
    const context = await createLinkConversionContext(tx);
    const results = [];
    for (const media of items) {
      const sourceError = unavailable.get(media.id);
      results.push(sourceError ? { ok: false as const, status: 409, error: sourceError } : await prepareConversion(media, tx, context, roots));
    }
    return results;
  }, { timeout: 60_000 });
  return prepared.map(result => "cleanup" in result ? result.cleanup(keepFiles) : result);
}
