import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { existingMediaPathResolver } from "@/lib/allowed-paths";
import { scheduleLibrarySearchWarmup } from "@/lib/library-search";
import { MEDIA_COPY_FILE, resolveMediaPath } from "@/lib/media-files";
import { createMediaWithRelations } from "@/lib/media-db";
import { probeMediaInfo } from "@/lib/media-probe";
import { inspectFile, inspectInBatches, mediaFileInspector } from "@/lib/media-file-state";
import { indexRegisteredPaths, RECOVERABLE_MEDIA, recoveryCandidates, registeredMedia, workingFolder } from "@/lib/media-reconnect";
import { probeListing } from "@/lib/media-storage";
import { canViewMedia } from "@/lib/media-visibility";
import { infoFromFileName, queueOnlineInfo } from "@/lib/import-info";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";

export { reconnectLocalFile, reconnectLocalFiles } from "@/lib/media-reconnect";

export async function scanLocalFolder(folder: string, user: SessionUser) {
  if (user.role !== "ADMIN" || !folder.trim() || folder.includes("\0")) throw new Error("설정한 미디어 폴더를 선택해 주세요.");
  const resolveFolder = await existingMediaPathResolver();
  const root = await resolveFolder(folder.trim());
  if (!root || root.split(path.sep).some(workingFolder)) throw new Error("설정한 미디어 폴더 안의 경로와 NAS 연결을 확인해 주세요.");
  const registered = await registeredMedia();
  const inspector = mediaFileInspector();
  const claims = await indexRegisteredPaths(registered, inspector, user);
  const knownSizes = new Set(registered.filter(media => canViewMedia(user, media)).map(media => media.fileSize));
  const items: { path: string; name: string; bytes: number; status: "new" | "registered" | "candidate" | "reconnect" }[] = [];
  const dirs = [root];
  let truncated = false;
  let unreadableFolders = 0;
  let unreadableFiles = 0;
  for (let index = 0; index < dirs.length && items.length < 1000; index++) {
    const dir = dirs[index];
    const entries = await probeListing(fs.promises.readdir(dir, { withFileTypes: true }).catch(() => null));
    if (!entries) {
      if (index === 0) throw new Error("선택한 폴더를 읽지 못했습니다. 경로와 NAS 연결을 확인해 주세요.");
      unreadableFolders++;
      continue;
    }
    const files: { path: string; name: string }[] = [];
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && !workingFolder(entry.name)) {
        if (dirs.length < 1000) dirs.push(file);
        else truncated = true;
      }
      if (entry.isFile() && RECOVERABLE_MEDIA.test(file) && !MEDIA_COPY_FILE.test(file) && !claims.excluded(file)) files.push({ path: file, name: entry.name });
    }
    const remaining = 1000 - items.length;
    if (files.length > remaining) truncated = true;
    for (const item of await inspectInBatches(files.slice(0, remaining), async item => ({ ...item, result: await inspectFile(item.path) }))) {
      if (item.result.kind !== "present") { unreadableFiles++; continue; }
      if (!item.result.bytes) continue;
      const occupied = claims.occupied(item.path);
      if (!occupied && claims.protectedCandidate(item.path, item.result.bytes)) continue;
      items.push({ path: item.path, name: item.name, bytes: item.result.bytes,
        status: occupied ? "registered" : knownSizes.has(item.result.bytes) ? "candidate" : "new" });
    }
    if (items.length >= 1000 && index + 1 < dirs.length) truncated = true;
  }
  const recovery = await recoveryCandidates(registered, items.filter(item => item.status !== "registered").map(({ path, bytes }) => ({ path, bytes })), inspector, user);
  const candidates = new Set(recovery.missing.flatMap(media => media.candidates.map(file => file.path)));
  for (const item of items) if (candidates.has(item.path)) item.status = "reconnect";
  return { items, ...recovery, truncated, unreadableFolders, unreadableFiles };
}

export async function fileContentHash(file: string) {
  const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex");
}

export async function importLocalFiles(files: unknown, user: SessionUser) {
  if (user.role !== "ADMIN" || !Array.isArray(files) || !files.length || files.length > 50 || files.some(f => typeof f !== "string")) throw new Error("가져올 파일을 1~50개 선택하세요");
  const imported: string[] = [], duplicates: string[] = [], errors: { file: string; error: string }[] = [];
  const registered = await registeredMedia();
  const inspector = mediaFileInspector();
  const [resolveFile, claims, persons] = await Promise.all([existingMediaPathResolver(), indexRegisteredPaths(registered, inspector, user), prisma.person.findMany({ select: { id: true, name: true } })]);
  const hashes = new Map<string, string>();
  const online: string[] = [];
  for (const file of [...new Set(files as string[])]) {
    try {
      const full = await resolveFile(file);
      if (!full || !RECOVERABLE_MEDIA.test(full) || full.split(path.sep).some(workingFolder)) throw new Error("설정한 미디어 폴더 안의 영상·음악 파일을 선택해 주세요.");
      const state = await inspectFile(full);
      if (state.kind !== "present") throw new Error("새 파일을 읽을 수 없습니다.");
      const bytes = state.bytes;
      if (claims.occupied(full) || claims.protectedCandidate(full, bytes)) { duplicates.push(file); continue; }
      // 내용 지문은 파일 전체를 읽어야 해(NAS에서는 내려받는 것과 같은 시간) 크기가 같은 등록 영상이 있을 때만 계산한다.
      // 새 영상은 비교할 대상이 없으므로 앞부분의 영상 정보만 읽고 바로 등록한다
      let hash: string | undefined;
      let duplicate = false;
      for (const m of registered) {
        if (m.fileSize !== bytes || (await inspector.inspect(m.filePath)).kind !== "present") continue;
        hash ??= await fileContentHash(full);
        let oldHash = hashes.get(m.id); if (!oldHash) { oldHash = await fileContentHash(resolveMediaPath(m.filePath)); hashes.set(m.id, oldHash); }
        if (oldHash === hash) { duplicate = true; break; }
      }
      if (duplicate) { duplicates.push(file); continue; }
      const info = await probeMediaInfo(full);
      // 앱이 받은 영상이면 파일 이름에서 원본 링크·제목·날짜·인물을 되살린다 (유튜브 제목·썸네일은 아래에서 뒤이어 받음)
      const named = infoFromFileName(full, persons);
      const media = await createMediaWithRelations({ title: named?.title ?? path.basename(full, path.extname(full)), filePath: full, thumbnailPath: null,
        sourceUrl: named?.sourceUrl ?? "", recordedAt: named?.recordedAt ?? null, personName: named?.person?.name ?? null,
        userId: user.id, durationSec: info.durationSec, width: info.width, height: info.height, fileSize: bytes });
      if (named) online.push(media.id);
      registered.push(media);
      claims.claim(full);
      if (hash) hashes.set(media.id, hash);
      imported.push(file);
    } catch (error) { errors.push({ file, error: error instanceof Error ? error.message : "등록 실패" }); }
  }
  if (imported.length > 0) scheduleLibrarySearchWarmup();
  queueOnlineInfo(online);
  return { imported, duplicates, errors, filled: online.length };
}
