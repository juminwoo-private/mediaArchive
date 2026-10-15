// 영상 추가(POST /api/media)와 수정(PATCH /api/media/[id])이 함께 쓰는 DB 헬퍼
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseTagInput } from "@/lib/media-form";
import { getYouTubeVideoId } from "@/lib/media-url";
import { deleteDerivedFiles, deleteMediaFiles, resolveMediaPath } from "@/lib/media-files";
import { saveChapters } from "@/lib/media-markers";
import { probeMediaInfo } from "@/lib/media-probe";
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
 * YouTube는 주소 형식(youtu.be, 시간 파라미터 등)이 달라도 영상 ID로 비교하고, 그 외 사이트는 주소가 같을 때만 중복으로 본다.
 */
export async function findDuplicateMedia(url: string) {
  const videoId = getYouTubeVideoId(url);
  const candidates = await prisma.media.findMany({
    where: videoId ? { sourceUrl: { contains: videoId } } : { sourceUrl: url },
    select: { id: true, title: true, sourceUrl: true, isHidden: true, userId: true },
  });
  return candidates.find(m => !videoId || (m.sourceUrl && getYouTubeVideoId(m.sourceUrl) === videoId)) ?? null;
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
  userId: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fileSize: number | null;
}

/** 영상·인물·태그를 한 트랜잭션으로 저장해 중간 실패 시 일부만 남지 않게 한다 */
export function createMediaWithRelations(input: NewMediaInput) {
  return prisma.$transaction(async tx => {
    const media = await tx.media.create({
      data: {
        title: input.title,
        filePath: input.filePath,
        thumbnailPath: input.thumbnailPath,
        sourceUrl: input.sourceUrl,
        memo: input.memo || null,
        recordedAt: input.recordedAt ? new Date(input.recordedAt) : null,
        type: "VIDEO",
        personId: await resolvePersonId(tx, input.personName ?? ""),
        userId: input.userId,
        durationSec: input.durationSec,
        width: input.width,
        height: input.height,
        fileSize: input.fileSize,
      },
    });
    await replaceTags(tx, media.id, input.tagsString ?? "");
    return media;
  });
}

/**
 * 다시 받은 파일로 기존 영상의 파일·길이·해상도·용량을 바꾸고, 이름이 달라진 옛 파일은 지운다.
 * (수정 화면의 "다시 받기"와 대기열의 여러 개 다시 받기 공용)
 */
export async function replaceMediaFile(
  media: { id: string; title: string; filePath: string; thumbnailPath: string | null },
  result: DownloadResult,
) {
  const probed = await probeMediaInfo(resolveMediaPath(result.filePath));
  const updated = await prisma.media.update({
    where: { id: media.id },
    data: {
      filePath: result.filePath,
      thumbnailPath: result.thumbnailPath,
      title: media.title !== "Unknown" ? media.title : result.title,
      durationSec: result.durationSec ?? probed.durationSec,
      width: result.width ?? probed.width,
      height: result.height ?? probed.height,
      fileSize: probed.fileSize,
    },
  });
  deleteMediaFiles({
    filePath: media.filePath && media.filePath !== result.filePath ? media.filePath : null,
    thumbnailPath: media.thumbnailPath && media.thumbnailPath !== result.thumbnailPath ? media.thumbnailPath : null,
  });
  // 같은 파일 이름으로 받았어도 탐색 미리보기·720p 사본은 새 영상 기준으로 다시 만든다
  deleteDerivedFiles(result.filePath);
  if (result.chapters?.length) await saveChapters(media.id, result.chapters);
  return updated;
}
