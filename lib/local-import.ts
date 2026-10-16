import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { isAllowedMediaPath, validateMediaFilePath, visibleLocalMediaFile } from "@/lib/allowed-paths";
import { resolveMediaPath } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { createMediaWithRelations } from "@/lib/media-db";
import { probeMediaInfo } from "@/lib/media-probe";
import type { SessionUser } from "@/lib/api-auth";

const mediaExtension = /\.(mp4|mkv|webm|mov|m4v|avi|mp3|m4a|opus|ogg|wav)$/i;
const canonical = (file: string) => { try { return fs.realpathSync(resolveMediaPath(file)); } catch { return path.resolve(resolveMediaPath(file)); } };

export async function scanLocalFolder(folder: string, user: SessionUser) {
  if (user.role !== "ADMIN" || !await isAllowedMediaPath(folder) || !fs.statSync(folder).isDirectory()) throw new Error("설정한 미디어 폴더 안의 디렉터리만 읽을 수 있습니다");
  const registered = await prisma.media.findMany({ where: visibleMediaWhere(user), select: { id: true, filePath: true, fileSize: true, title: true } });
  const visibleFile = await visibleLocalMediaFile(user);
  const known = new Set(registered.map(m => canonical(m.filePath)));
  const items: { path: string; name: string; bytes: number; status: "new" | "registered" | "candidate" }[] = [];
  const dirs = [canonical(folder)]; const seen = new Set<string>(); let truncated = false;
  while (dirs.length) {
    const dir = dirs.shift()!; if (seen.has(dir)) continue; seen.add(dir);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue; // 링크를 통해 허용 폴더 밖으로 나가지 않는다.
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (seen.size + dirs.length < 1000) dirs.push(file); continue; }
      if (!entry.isFile() || !mediaExtension.test(file) || /\.720p\.mp4$/i.test(file) || !visibleFile(file)) continue;
      const bytes = fs.statSync(file).size;
      items.push({ path: file, name: entry.name, bytes, status: known.has(canonical(file)) ? "registered" : registered.some(m => m.fileSize === bytes) ? "candidate" : "new" });
      if (items.length >= 1000) { truncated = true; break; }
    }
    if (truncated) break;
  }
  const missing = registered.filter(m => !fs.existsSync(resolveMediaPath(m.filePath))).map(m => ({ id: m.id, title: m.title, previousPath: m.filePath, candidates: items.filter(i => path.basename(i.path).toLowerCase() === path.basename(m.filePath).toLowerCase() && (m.fileSize === null || i.bytes === m.fileSize)).map(i => i.path) }));
  return { items, missing, truncated };
}

export async function fileContentHash(file: string) {
  const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex");
}

export async function importLocalFiles(files: unknown, user: SessionUser) {
  if (user.role !== "ADMIN" || !Array.isArray(files) || !files.length || files.length > 50 || files.some(f => typeof f !== "string")) throw new Error("가져올 파일을 1~50개 선택하세요");
  const imported: string[] = [], duplicates: string[] = [], errors: { file: string; error: string }[] = [];
  const registered = await prisma.media.findMany({ select: { id: true, filePath: true, fileSize: true } });
  const hashes = new Map<string, string>();
  for (const file of [...new Set(files as string[])]) {
    try {
      const error = await validateMediaFilePath(file); if (error) throw new Error(error);
      const full = canonical(file), bytes = fs.statSync(full).size;
      if (registered.some(m => canonical(m.filePath) === full)) { duplicates.push(file); continue; }
      const hash = await fileContentHash(full);
      let duplicate = false;
      for (const m of registered) {
        if (m.fileSize !== bytes || !fs.existsSync(resolveMediaPath(m.filePath))) continue;
        let oldHash = hashes.get(m.id); if (!oldHash) { oldHash = await fileContentHash(resolveMediaPath(m.filePath)); hashes.set(m.id, oldHash); }
        if (oldHash === hash) { duplicate = true; break; }
      }
      if (duplicate) { duplicates.push(file); continue; }
      const info = await probeMediaInfo(full);
      const media = await createMediaWithRelations({ title: path.basename(full, path.extname(full)), filePath: full, thumbnailPath: null, sourceUrl: "", userId: user.id, durationSec: info.durationSec, width: info.width, height: info.height, fileSize: bytes });
      registered.push({ id: media.id, filePath: full, fileSize: bytes }); hashes.set(media.id, hash); imported.push(file);
    } catch (error) { errors.push({ file, error: error instanceof Error ? error.message : "등록 실패" }); }
  }
  return { imported, duplicates, errors };
}

export async function reconnectLocalFile(id: string, file: string, user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 파일을 다시 연결할 수 있습니다");
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) throw new Error("영상을 찾을 수 없습니다");
  if (fs.existsSync(resolveMediaPath(media.filePath))) throw new Error("기존 파일이 존재하므로 경로를 덮어쓰지 않았습니다");
  const error = await validateMediaFilePath(file); if (error) throw new Error(error);
  const bytes = fs.statSync(file).size;
  if (path.basename(file).toLowerCase() !== path.basename(media.filePath).toLowerCase() || (media.fileSize !== null && bytes !== media.fileSize)) throw new Error("파일 이름과 크기가 기존 정보와 일치하지 않습니다");
  await prisma.media.update({ where: { id }, data: { filePath: canonical(file) } });
  return { success: true };
}
