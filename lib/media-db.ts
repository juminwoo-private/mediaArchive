// 영상 추가(POST /api/media)와 수정(PATCH /api/media/[id])이 함께 쓰는 DB 헬퍼
import fs from "node:fs";
import path from "node:path";
import type { Media, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseTagInput } from "@/lib/media-form";
import { sameVideoUrl } from "@/lib/media-url";
import { deleteMediaFiles, mediaDeletionPaths, resolveMediaPath } from "@/lib/media-files";
import { saveChapters } from "@/lib/media-markers";
import { archiveImportedSubtitles } from "@/lib/imported-subtitles";
import { DownloadCanceledError } from "@/lib/downloader";
import { probeMediaInfo } from "@/lib/media-probe";
import { scheduleLibrarySearchWarmup } from "@/lib/library-search";
import { sharesStorage } from "@/lib/media-storage";
import { refreshInfoFiles } from "@/lib/media-info-file";
import { invalidateTranscodeState } from "@/lib/media-transcode";
import { invalidateAutoSubtitles } from "@/lib/auto-subtitles";
import type { DownloadResult } from "@/lib/downloader";

type Tx = Prisma.TransactionClient;

// "아이유", " 아이유 ", "IU"와 "iu"처럼 공백·대소문자만 다른 이름을 같은 항목으로 본다
export const matchKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** 이름 앞뒤·중복 공백 정리 */
export const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

/** 인물 이름으로 기존 인물을 찾거나 새로 만든다. 빈 이름이면 null(인물 없음) */
export async function resolvePersonId(tx: Tx, rawName: string): Promise<string | null> {
  const name = cleanName(rawName);
  if (!name) return null;
  const persons = await tx.person.findMany({ select: { id: true, name: true } });
  const existing = persons.find(p => matchKey(p.name) === matchKey(name));
  if (existing) return existing.id;
  const created = await tx.person.create({ data: { name } });
  return created.id;
}

/** 쉼표 구분 태그 입력을 태그 id 목록으로 바꾼다 (없는 태그는 만들고, 대소문자·공백만 다르면 기존 태그 사용) */
async function resolveTagIds(tx: Tx, tagsString: string): Promise<string[]> {
  const names = parseTagInput(tagsString);
  if (names.length === 0) return [];

  const allTags = await tx.tag.findMany({ select: { id: true, name: true } });
  const tagIds = new Set<string>();
  for (const name of names) {
    const existing = allTags.find(t => matchKey(t.name) === matchKey(name));
    const tag = existing ?? await tx.tag.create({ data: { name } });
    if (!existing) allTags.push(tag);
    tagIds.add(tag.id);
  }
  return [...tagIds];
}

/** 영상의 태그를 쉼표 구분 입력값으로 통째로 교체한다 */
export async function replaceTags(tx: Tx, mediaId: string, tagsString: string): Promise<void> {
  await tx.mediaTag.deleteMany({ where: { mediaId } });
  const tagIds = await resolveTagIds(tx, tagsString);
  await tx.mediaTag.createMany({ data: tagIds.map(tagId => ({ mediaId, tagId })) });
}

/** 여러 영상에 태그를 더한다 (기존 태그는 유지) */
export async function addTags(tx: Tx, mediaIds: string[], tagsString: string): Promise<void> {
  const tagIds = await resolveTagIds(tx, tagsString);
  if (tagIds.length === 0) return;
  const existing = new Set(
    (await tx.mediaTag.findMany({ where: { mediaId: { in: mediaIds }, tagId: { in: tagIds } } }))
      .map(mt => `${mt.mediaId}:${mt.tagId}`)
  );
  const data = mediaIds.flatMap(mediaId =>
    tagIds.filter(tagId => !existing.has(`${mediaId}:${tagId}`)).map(tagId => ({ mediaId, tagId }))
  );
  await tx.mediaTag.createMany({ data });
}

/**
 * 이미 저장된 같은 영상을 찾는다.
 * 주소 형식이 달라도 같은 영상으로 볼지는 sameVideoUrl이 정한다.
 */
export async function findDuplicateMedia(url: string) {
  const same = sameVideoUrl(url);
  const candidates = await prisma.media.findMany({
    where: { deletedAt: null, sourceUrl: same.where },
    select: { id: true, title: true, sourceUrl: true, isHidden: true, userId: true },
  });
  return candidates.find(m => m.sourceUrl && same.matches(m.sourceUrl)) ?? null;
}

export interface NewMediaInput {
  title: string;
  filePath: string;
  thumbnailPath: string | null;
  sourceUrl: string;
  memo?: string | null;
  recordedAt?: string | null;
  personName?: string | null;
  tagsString?: string | null;
  /** 다른 서버가 남긴 정보 파일에 시크릿으로 적혀 있던 영상 (NAS에서 가져오기) */
  isHidden?: boolean;
  userId: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fileSize: number | null;
}

/** 영상·인물·태그를 한 트랜잭션으로 저장해 중간 실패 시 일부만 남지 않게 한다 */
export async function createMediaWithRelations(input: NewMediaInput) {
  const media = await prisma.$transaction(async tx => {
    const created = await tx.media.create({
      data: {
        title: input.title,
        filePath: input.filePath,
        thumbnailPath: input.thumbnailPath,
        sourceUrl: input.sourceUrl,
        memo: input.memo || null,
        recordedAt: input.recordedAt ? new Date(input.recordedAt) : null,
        type: "VIDEO",
        personId: await resolvePersonId(tx, input.personName ?? ""),
        ...(input.isHidden ? { isHidden: true } : {}),
        userId: input.userId,
        durationSec: input.durationSec,
        width: input.width,
        height: input.height,
        fileSize: input.fileSize,
      },
    });
    await replaceTags(tx, created.id, input.tagsString ?? "");
    return created;
  });
  scheduleLibrarySearchWarmup();
  refreshInfoFiles([media.id]);
  if (media.personId && !media.isHidden) {
    void import("./web-push").then(m => m.triggerWebPushDigestsForArtist(media.personId!, "artist-new")).catch(() => {});
  }
  return media;
}

/**
 * 다시 받은 파일로 기존 영상의 파일·길이·해상도·용량을 바꾸고, 이름이 달라진 옛 파일은 지운다.
 * (수정 화면의 "다시 받기"와 대기열의 여러 개 다시 받기 공용)
 */
export async function replaceMediaFile(
  media: Pick<Media, "id" | "filePath" | "thumbnailPath" | "sourceUrl">,
  result: DownloadResult,
  signal?: AbortSignal,
) {
  if (!result.filePath) throw new Error("다운로드한 파일을 찾을 수 없습니다.");
  let updated: Media;
  try {
    const probed = await probeMediaInfo(resolveMediaPath(result.filePath));
    updated = await prisma.$transaction(async tx => {
      if (signal?.aborted) throw new DownloadCanceledError();
      const where = { id: media.id, filePath: media.filePath, thumbnailPath: media.thumbnailPath, sourceUrl: media.sourceUrl, deletedAt: null };
      const current = await tx.media.findUnique({ where, select: { title: true } });
      if (!current) throw new Error("다운로드 중 영상 정보가 변경되었습니다. 현재 원본 주소를 확인한 뒤 다시 시도해 주세요.");
      await archiveImportedSubtitles(media, tx);
      await tx.settings.deleteMany({ where: { key: "INTEGRITY:" + media.id } });
      if (signal?.aborted) throw new DownloadCanceledError();
      return tx.media.update({
        where,
        data: {
          filePath: result.filePath,
          thumbnailPath: result.thumbnailPath,
          ...(current.title === "Unknown" ? { title: result.title } : {}),
          durationSec: result.durationSec ?? probed.durationSec,
          width: result.width ?? probed.width,
          height: result.height ?? probed.height,
          fileSize: probed.fileSize,
        },
      });
    });
  } catch (error) {
    deleteMediaFiles({
      filePath: result.filePath !== media.filePath ? result.filePath : null,
      thumbnailPath: result.thumbnailPath !== media.thumbnailPath ? result.thumbnailPath : null,
    });
    throw error;
  }
  try {
    await removeUnreferencedMediaFiles({
      filePath: media.filePath !== updated.filePath ? media.filePath : null,
      thumbnailPath: media.thumbnailPath !== updated.thumbnailPath ? media.thumbnailPath : null,
    });
  } catch (error) {
    console.warn("[redownload] 이전 파일 정리 보류", error);
  }
  invalidateTranscodeState?.(media.id, media.filePath);
  invalidateTranscodeState?.(media.id, updated.filePath);
  invalidateAutoSubtitles?.(media.id);
  if (result.chapters?.length) await saveChapters(media.id, result.chapters);
  refreshInfoFiles([media.id]);
  return updated;
}

async function removeUnreferencedMediaFiles(previous: { filePath: string | null; thumbnailPath: string | null }) {
  // 다른 PC의 서버와 저장 폴더를 같이 쓰는 중이면 그 서버는 아직 예전 파일을 가리키고 있어 남겨 둔다
  if (await sharesStorage()) return;
  const directoryEntries = new Map<string, string[]>();
  const rawPrevious = mediaDeletionPaths(previous, directoryEntries);
  const existsChecks = await Promise.all(rawPrevious.map(async file => {
    try {
      await fs.promises.access(file);
      return file;
    } catch {
      return null;
    }
  }));
  const previousFiles = existsChecks.filter((file): file is string => file !== null);
  if (!previousFiles.length) return;

  // 새 파일 경로가 커밋된 뒤 참조를 다시 확인한다. 휴지통 항목과 경로 별칭도 포함한다.
  const prevNames = new Set(previousFiles.map(file => path.basename(file).toLowerCase()));
  const rows = await prisma.media.findMany({ select: { filePath: true, thumbnailPath: true } });
  const canonicalKey = async (file: string) => {
    try {
      const canonical = await fs.promises.realpath(file);
      return process.platform === "win32" ? canonical.toLowerCase() : canonical;
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
      throw error;
    }
  };
  const referencePaths = new Set(
    rows
      .flatMap(row => mediaDeletionPaths(row, directoryEntries))
      .filter(ref => prevNames.has(path.basename(ref).toLowerCase())),
  );
  const referenced = new Set((await Promise.all([...referencePaths].map(canonicalKey))).filter((k): k is string => k !== null));
  for (const file of previousFiles) {
    const key = await canonicalKey(file);
    if (!key || referenced.has(key)) continue;
    try {
      await fs.promises.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[redownload] 이전 파일 정리 보류", file, error);
    }
  }
}
