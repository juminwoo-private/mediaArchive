import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { existingMediaPathResolver } from "@/lib/allowed-paths";
import { inspectFile, inspectInBatches, mediaFileInspector } from "@/lib/media-file-state";
import { LOW_QUALITY_FILE, resolveMediaPath } from "@/lib/media-files";
import { canViewMedia, visibleMediaWhere } from "@/lib/media-visibility";
import { probeFileSystem } from "@/lib/media-storage";
import type { SessionUser } from "@/lib/api-auth";

export const RECOVERABLE_MEDIA = /\.(mp4|mkv|webm|mov|m4v|avi|mp3|m4a|opus|ogg|wav)$/i;
export const workingFolder = (name: string) => /^(\.download-|mediaArchive-files-)/i.test(name);
const nameKey = (file: string) => path.basename(file).normalize("NFC").toLowerCase();
const pathKey = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
const localPath = (value: string | null) => value && !/^https?:\/\//i.test(value) ? resolveMediaPath(value) : null;

export const registeredMedia = () => prisma.media.findMany({ select: {
  id: true, title: true, filePath: true, fileSize: true, thumbnailPath: true, isHidden: true, deletedAt: true, userId: true,
} });
type MediaRow = Awaited<ReturnType<typeof registeredMedia>>[number];
type Inspector = ReturnType<typeof mediaFileInspector>;

export async function indexRegisteredPaths(rows: MediaRow[], inspector: Inspector, user: SessionUser) {
  const claims = await inspectInBatches(rows, async media => {
    const visible = canViewMedia(user, media);
    return Promise.all([media.filePath, visible ? null : media.thumbnailPath].map(async stored => {
      const full = localPath(stored);
      if (!full) return null;
      const canonical = await inspector.reachable(full) ? await probeFileSystem(fs.realpath(full).catch(() => null)) : null;
      return { visible, keys: canonical ? [pathKey(full), pathKey(canonical)] : [pathKey(full)] };
    }));
  });
  const occupied = new Set<string>();
  const excluded = new Set<string>();
  const protectedNames = new Map<string, Set<number | null>>();
  const protectedThumbnails = new Set<string>();
  for (const row of rows) {
    if (canViewMedia(user, row)) continue;
    if (localPath(row.filePath)) {
      const name = nameKey(row.filePath);
      const sizes = protectedNames.get(name) ?? new Set<number | null>();
      sizes.add(row.fileSize);
      protectedNames.set(name, sizes);
    }
    if (row.thumbnailPath && localPath(row.thumbnailPath)) protectedThumbnails.add(nameKey(row.thumbnailPath));
  }
  for (const claim of claims.flat()) {
    if (!claim) continue;
    for (const key of claim.keys) {
      occupied.add(key);
      if (!claim.visible) excluded.add(key);
    }
  }
  return {
    occupied: (file: string) => occupied.has(pathKey(file)),
    excluded: (file: string) => excluded.has(pathKey(file)),
    protectedCandidate: (file: string, bytes: number) => {
      const sizes = protectedNames.get(nameKey(file));
      return Boolean(sizes && (sizes.has(null) || sizes.has(bytes)));
    },
    protectedThumbnail: (file: string) => excluded.has(pathKey(file)) || protectedThumbnails.has(nameKey(file)),
    claim: (file: string) => occupied.add(pathKey(file)),
  };
}

const matches = (oldPath: string, bytes: number | null, candidate: { path: string; bytes: number }) =>
  nameKey(candidate.path) === nameKey(oldPath) && (bytes === null || bytes === candidate.bytes);

export async function recoveryCandidates(
  rows: MediaRow[], files: { path: string; bytes: number }[], inspector: Inspector, user: SessionUser,
) {
  const byName = new Map<string, typeof files>();
  for (const file of files) {
    const key = nameKey(file.path);
    const group = byName.get(key) ?? [];
    group.push(file);
    byName.set(key, group);
  }
  const statuses = await inspectInBatches(rows.filter(row => canViewMedia(user, row)), async row => ({ row, state: await inspector.inspect(row.filePath) }));
  const missing = statuses.flatMap(({ row, state }) => state.kind !== "missing" ? [] : [{
    id: row.id, title: row.title, previousPath: row.filePath, sizeKnown: row.fileSize !== null,
    candidates: (byName.get(nameKey(row.filePath)) ?? []).filter(file => matches(row.filePath, row.fileSize, file)),
  }]);
  return { missing, unavailable: statuses.filter(({ state }) => state.kind === "unavailable").length };
}

async function reconnectContext(user: SessionUser) {
  const rows = await registeredMedia();
  const inspector = mediaFileInspector();
  const [resolveCandidate, index] = await Promise.all([existingMediaPathResolver(), indexRegisteredPaths(rows, inspector, user)]);
  return { rows, inspector, resolveCandidate, index };
}

export type ReconnectSelection = { id: string; path: string; previousPath?: string };

async function reconnectSelection({ id, path: file, previousPath }: ReconnectSelection, user: SessionUser, context: Awaited<ReturnType<typeof reconnectContext>>) {
  const { rows, inspector, resolveCandidate, index } = context;
  const media = rows.find(row => row.id === id && canViewMedia(user, row));
  if (!media) throw new Error("영상을 찾을 수 없습니다.");
  if (previousPath !== undefined && media.filePath !== previousPath) throw new Error("영상 경로가 바뀌었습니다. 폴더를 다시 확인해 주세요.");
  const original = await inspector.inspect(media.filePath);
  if (original.kind === "link") throw new Error("링크로 재생하는 영상입니다.");
  if (original.kind === "unavailable") throw new Error("이전 NAS 또는 저장소에 연결한 뒤 다시 확인해 주세요.");
  if (original.kind !== "missing") throw new Error("기존 파일이 여전히 있습니다.");

  const candidate = await resolveCandidate(file);
  if (!candidate || !RECOVERABLE_MEDIA.test(candidate) || LOW_QUALITY_FILE.test(candidate) || candidate.split(path.sep).some(workingFolder)) {
    throw new Error("설정한 미디어 폴더 안의 영상·음악 파일을 선택해 주세요.");
  }
  const stat = await inspectFile(candidate);
  if (stat.kind !== "present" || !stat.bytes) throw new Error("새 파일을 읽을 수 없습니다.");
  if (!matches(media.filePath, media.fileSize, { path: candidate, bytes: stat.bytes })) {
    throw new Error("파일 이름과 저장된 크기를 확인해 주세요.");
  }
  if (index.occupied(candidate) || index.protectedCandidate(candidate, stat.bytes)) throw new Error("다른 항목에 연결된 파일이거나 연결할 수 없는 파일입니다.");

  let thumbnailPath: string | undefined;
  const oldThumbnail = localPath(media.thumbnailPath);
  if (oldThumbnail && pathKey(path.dirname(oldThumbnail)) === pathKey(path.dirname(resolveMediaPath(media.filePath)))
    && /\.(jpg|jpeg|png|webp|gif)$/i.test(oldThumbnail) && (await inspector.inspect(oldThumbnail)).kind === "missing") {
    const moved = await resolveCandidate(path.join(path.dirname(candidate), path.basename(oldThumbnail)));
    if (moved && !index.protectedThumbnail(moved) && (await inspectFile(moved)).kind === "present") thumbnailPath = moved;
  }

  const latest = await mediaFileInspector().inspect(media.filePath);
  if (latest.kind !== "missing") throw new Error("기존 파일 상태가 바뀌었습니다. 폴더를 다시 확인해 주세요.");
  const currentCandidate = await inspectFile(candidate);
  if (currentCandidate.kind !== "present" || currentCandidate.bytes !== stat.bytes) throw new Error("후보 파일이 바뀌었습니다. 폴더를 다시 확인해 주세요.");

  await prisma.$transaction(async tx => {
    const elsewhere = await tx.media.findFirst({ where: { id: { not: id }, filePath: candidate }, select: { id: true } });
    if (elsewhere) throw new Error("이미 다른 항목에 연결된 파일입니다.");
    const changed = await tx.media.updateMany({
      where: { id, filePath: media.filePath, fileSize: media.fileSize, thumbnailPath: media.thumbnailPath, AND: visibleMediaWhere(user) },
      data: { filePath: candidate, fileSize: stat.bytes, ...(thumbnailPath ? { thumbnailPath } : {}) },
    });
    if (changed.count !== 1) throw new Error("영상 정보가 바뀌었습니다. 폴더를 다시 확인해 주세요.");
  });
  context.index.claim(candidate);
  return { success: true };
}

const validSelection = (value: unknown): value is ReconnectSelection => {
  if (!value || typeof value !== "object") return false;
  const { id, path: file, previousPath } = value as Partial<ReconnectSelection>;
  return typeof id === "string" && Boolean(id) && typeof file === "string" && Boolean(file) && !file.includes("\0")
    && (previousPath === undefined || typeof previousPath === "string");
};

export async function reconnectLocalFile(id: unknown, file: unknown, user: SessionUser, previousPath?: unknown) {
  if (user.role !== "ADMIN") throw new Error("관리자만 파일을 다시 연결할 수 있습니다");
  const selection = { id, path: file, previousPath };
  if (!validSelection(selection)) throw new Error("연결할 영상과 파일을 선택해 주세요.");
  return reconnectSelection(selection, user, await reconnectContext(user));
}

export async function reconnectLocalFiles(selections: unknown, user: SessionUser) {
  if (user.role !== "ADMIN" || !Array.isArray(selections) || !selections.length || selections.length > 50 || !selections.every(validSelection)) {
    throw new Error("다시 연결할 영상을 1~50개 선택해 주세요.");
  }
  const context = await reconnectContext(user);
  const connected: string[] = [];
  const errors: { id: string; error: string }[] = [];
  for (const selection of selections) {
    try {
      await reconnectSelection(selection, user, context);
      connected.push(selection.id);
    } catch (error) {
      errors.push({ id: selection.id, error: error instanceof Error ? error.message : "다시 연결하지 못했습니다." });
    }
  }
  return { connected, errors };
}
