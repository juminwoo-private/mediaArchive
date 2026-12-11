// 저장 폴더 주소가 바뀌었을 때(NAS IP·이름 변경 등) DB에 적힌 영상·썸네일 경로를 새 주소로 바꾼다 (서버 전용)
// 파일은 옮기지 않는다. 자막·720p 사본·탐색 미리보기는 영상 경로에서 계산하므로 따라서 바뀐다.
import path from "path";
import { prisma } from "@/lib/prisma";
import { createLibraryBackup } from "@/lib/library-backups";
import { fileExistsSoon } from "@/lib/media-storage";

// 미리 세기 때 새 경로에 실제 파일이 있는지 몇 개만 확인한다 (파일을 옮기지 않고 바꾸면 모두 "파일 없음"이 되므로)
const SAMPLE_SIZE = 5;

const normalize = (value: string) => value.trim().replace(/[\\/]/g, path.sep).replace(/[\\/]+$/, "");

/** stored가 from 폴더 안이면 to 폴더 기준 경로, 아니면 null. 대소문자는 무시하고 폴더 경계에서만 맞춘다(media ≠ media2) */
export function relocatePath(stored: string | null, from: string, to: string): string | null {
  if (!stored) return null;
  const source = normalize(from);
  const value = normalize(stored);
  if (!source || value.length <= source.length || value[source.length] !== path.sep) return null;
  if (value.slice(0, source.length).toLowerCase() !== source.toLowerCase()) return null;
  return normalize(to) + value.slice(source.length);
}

/**
 * apply=false면 바꿀 영상 수와, 새 경로에서 몇 개를 확인해 찾은 수를 알려 준다 `{count, sampled, found}`.
 * apply=true면 DB를 먼저 백업하고 한 번에 바꾼다 `{count, backup}`. 숨김·휴지통 영상도 포함
 */
export async function relocateMediaPaths(from: string, to: string, apply: boolean) {
  const medias = await prisma.media.findMany({ select: { id: true, filePath: true, thumbnailPath: true } });
  const changes = medias.flatMap(media => {
    const filePath = relocatePath(media.filePath, from, to);
    const thumbnailPath = relocatePath(media.thumbnailPath, from, to);
    if (!filePath && !thumbnailPath) return [];
    return [{ id: media.id, data: { ...(filePath ? { filePath } : {}), ...(thumbnailPath ? { thumbnailPath } : {}) } }];
  });
  if (!apply) {
    const sample = changes.flatMap(change => change.data.filePath ? [change.data.filePath] : []).slice(0, SAMPLE_SIZE);
    const found = (await Promise.all(sample.map(fileExistsSoon))).filter(Boolean).length;
    return { count: changes.length, sampled: sample.length, found };
  }
  if (!changes.length) return { count: 0, backup: null };
  const backup = await createLibraryBackup();
  await prisma.$transaction(changes.map(({ id, data }) => prisma.media.update({ where: { id }, data })));
  return { count: changes.length, backup: backup.name };
}
