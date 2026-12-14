// 저장 폴더 주소가 바뀌었을 때(NAS IP·이름 변경 등) DB에 적힌 영상·썸네일 경로를 새 주소로 바꾼다 (서버 전용)
// 파일은 옮기지 않는다. 자막·720p 사본·탐색 미리보기는 영상 경로에서 계산하므로 따라서 바뀐다.
import path from "path";
import { prisma } from "@/lib/prisma";
import { createLibraryBackup } from "@/lib/library-backups";
import { inspectInBatches, mediaFileInspector, networkShareRoot } from "@/lib/media-file-state";
import { isNetworkPath } from "@/lib/media-storage";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";

const normalize = (value: string) => path.normalize(value.trim().replace(/[\\/]/g, path.sep)).replace(/[\\/]+$/, "");
const isRelocatableStoredPath = (value: string | null): value is string =>
  Boolean(value && !/^https?:\/\//i.test(value) && !value.startsWith("/media/") && path.isAbsolute(value.trim()));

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
 * 미리보기와 적용에서 각각 새 파일을 검증한다. 적용 시 DB를 백업하고 기존 경로가 그대로인 행만 갱신한다.
 */
export async function relocateMediaPaths(from: string, to: string, apply: boolean, user?: SessionUser | null) {
  if (!from.trim() || !to.trim()) throw new Error("이전 경로와 새 경로를 입력해 주세요.");
  const nested = Boolean(relocatePath(to, from, from));
  const target = (stored: string | null) => nested && relocatePath(stored, to, to) ? null : relocatePath(stored, from, to);
  const medias = await prisma.media.findMany({
    ...(user ? { where: { deletedAt: null, AND: visibleMediaWhere(user) } } : {}),
    select: { id: true, filePath: true, thumbnailPath: true, fileSize: true },
  });
  const candidates = medias.flatMap(media => {
    const filePath = target(media.filePath);
    const thumbnailPath = target(media.thumbnailPath);
    return filePath || thumbnailPath ? [{ media, filePath, thumbnailPath }] : [];
  });
  const inspector = mediaFileInspector();
  const checked = await inspectInBatches(candidates, async ({ media, filePath, thumbnailPath }) => {
    if (filePath) {
      const file = await inspector.inspect(filePath);
      if (file.kind !== "present" || (media.fileSize !== null && file.bytes !== media.fileSize)) return null;
    }
    const thumbnailFound = thumbnailPath && (await inspector.inspect(thumbnailPath)).kind === "present";
    if (!filePath && !thumbnailFound) return null;
    return { media, filePath, thumbnailPath: thumbnailFound ? thumbnailPath : null, skippedThumbnail: Boolean(thumbnailPath && !thumbnailFound) };
  });
  const changes = checked.filter(change => change !== null);
  const skipped = candidates.length - changes.length;
  const skippedThumbnails = changes.filter(change => change.skippedThumbnail).length;
  if (!apply) return { count: candidates.length, found: changes.length, skipped, skippedThumbnails };
  if (!changes.length) return { count: 0, skipped, skippedThumbnails, backup: null };
  const backup = await createLibraryBackup();
  const updated = await prisma.$transaction(changes.map(({ media, filePath, thumbnailPath }) => prisma.media.updateMany({
    where: { id: media.id, filePath: media.filePath, thumbnailPath: media.thumbnailPath, fileSize: media.fileSize },
    data: { ...(filePath ? { filePath } : {}), ...(thumbnailPath ? { thumbnailPath } : {}) },
  })));
  const count = updated.reduce((sum, result) => sum + result.count, 0);
  return { count, skipped: candidates.length - count, skippedThumbnails, backup: backup.name };
}

/** 현재 저장 경로(`to`) 바깥의 절대 경로를 가리키는 미디어의 이전 루트 폴더 목록을 DB에서 찾아 개수를 센다 */
export async function findRelocatableSources(to: string, user?: SessionUser | null): Promise<{ from: string; count: number }[]> {
  const targetRoot = normalize(to);
  if (!targetRoot) return [];
  const targetKey = targetRoot.toLowerCase();

  const medias = await prisma.media.findMany({
    ...(user ? { where: { deletedAt: null, AND: visibleMediaWhere(user) } } : {}),
    select: { id: true, filePath: true, thumbnailPath: true },
  });

  const groups = new Map<string, { from: string; ids: Set<string> }>();
  for (const media of medias) {
    for (const stored of [media.filePath, media.thumbnailPath]) {
      if (!isRelocatableStoredPath(stored)) continue;
      if (relocatePath(stored, targetRoot, targetRoot) !== null || normalize(stored).toLowerCase() === targetKey) continue;

      let source: string | null;
      if (isNetworkPath(stored)) {
        const share = networkShareRoot(stored);
        source = share ? normalize(share) : null;
      } else {
        const dir = normalize(path.dirname(stored));
        const driveRoot = path.parse(dir).root.replace(/[\\/]+$/, "");
        source = dir.toLowerCase() === driveRoot.toLowerCase() ? null : dir;
      }
      if (!source) continue;

      const key = source.toLowerCase();
      if (key === targetKey) continue;

      const existing = groups.get(key);
      if (existing) existing.ids.add(media.id);
      else groups.set(key, { from: source, ids: new Set([media.id]) });
    }
  }

  return Array.from(groups.values(), ({ from, ids }) => ({ from, count: ids.size }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);
}
