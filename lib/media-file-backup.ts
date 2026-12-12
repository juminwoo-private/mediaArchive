// 파일 사본과 복원에 사용할 파일 목록을 별도 저장소에 기록한다.
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { findSubtitleFiles, resolveMediaPath } from "@/lib/media-files";
import { isNetworkPath } from "@/lib/media-storage";

export type FileBackupProgress = { total: number; pending: number; copied: number; failed: number; unreadableFolders: number };
type Copy = { backupPath: string; bytes: number; modifiedAt: string };
type Entry = Copy & { originalPath: string; previousCopies?: Copy[] };
const manifestName = "manifest.json";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

const isInside = (root: string, candidate: string) => {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const networkHost = (value: string) => {
  if (!isNetworkPath(value)) return null;
  const match = value.match(/^(?:\\\\\?\\UNC\\|[\\/]{2})([^\\/]+)/i);
  return match?.[1]?.toLowerCase() ?? null;
};

export function sharesSourceLocation(target: string, source: string) {
  const host = networkHost(target);
  return isInside(source, target) || isInside(target, source) || (host !== null && host === networkHost(source));
}

export async function backupDirectoryEntry(dir: string, create = false) {
  if (create) await fs.mkdir(dir, { mode: 0o700 }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error("백업 폴더는 일반 폴더여야 합니다.");
}

async function discoverFiles() {
  const [media, people] = await Promise.all([
    prisma.media.findMany({ select: { filePath: true, thumbnailPath: true } }),
    prisma.person.findMany({ where: { profileImage: { not: null } }, select: { profileImage: true } }),
  ]);
  const files = new Set<string>();
  const folders = new Map<string, string[]>();
  let unreadableFolders = 0;
  const add = (stored: string | null) => {
    if (!stored || /^https?:/i.test(stored)) return;
    const resolved = resolveMediaPath(stored);
    if (path.isAbsolute(resolved)) files.add(path.resolve(resolved));
  };
  for (const item of media) {
    add(item.thumbnailPath);
    add(item.filePath);
    if (!item.filePath || /^https?:/i.test(item.filePath)) continue;
    const dir = path.dirname(resolveMediaPath(item.filePath));
    if (!path.isAbsolute(dir)) continue;
    if (!folders.has(dir)) {
      try { folders.set(dir, await fs.readdir(dir)); }
      catch { folders.set(dir, []); unreadableFolders++; }
    }
    for (const subtitle of findSubtitleFiles(item.filePath, folders)) add(subtitle.fullPath);
  }
  for (const person of people) add(person.profileImage);
  return { files, unreadableFolders };
}

async function readManifest(dir: string): Promise<Record<string, Entry>> {
  const file = path.join(dir, manifestName);
  try {
    if (!(await fs.lstat(file)).isFile()) throw new Error("백업 파일 목록을 확인해 주세요.");
    const value = JSON.parse(await fs.readFile(file, "utf8"));
    if (value.version !== 1 || !value.files || typeof value.files !== "object" || Array.isArray(value.files)) {
      throw new Error("백업 파일 목록 형식을 확인해 주세요.");
    }
    return value.files;
  } catch (error) {
    if (absent(error)) return {};
    throw error;
  }
}

const revision = (stat: { size: number; mtimeMs: number; ctimeMs: number; ino: number }) =>
  `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;

async function copyRevision(dir: string, source: string, key: string) {
  const src = await fs.stat(source);
  if (!src.isFile()) throw new Error("원본 파일을 확인해 주세요.");
  const folder = path.join(dir, "files", key);
  await backupDirectoryEntry(folder, true);
  const name = `${digest(revision(src)).slice(0, 24)}${path.extname(source)}`;
  const target = path.join(folder, name);
  const saved = await fs.lstat(target).catch(error => { if (!absent(error)) throw error; return null; });
  if (saved && !saved.isFile()) throw new Error("백업 사본 경로를 확인해 주세요.");
  const copied = saved?.size !== src.size;
  if (copied) {
    // 파일마다 임시 경로를 고정해 서버 종료로 남은 미완성 사본을 다음 실행에서 정리한다.
    const tmp = path.join(folder, ".partial");
    await fs.rm(tmp, { force: true });
    try {
      await fs.copyFile(source, tmp, constants.COPYFILE_EXCL);
      if (revision(await fs.stat(source)) !== revision(src) || (await fs.stat(tmp)).size !== src.size) {
        throw new Error("복사하는 동안 원본 파일이 변경됐습니다.");
      }
      await fs.rename(tmp, target);
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }
  const entry: Entry = { originalPath: source, backupPath: `files/${key}/${name}`, bytes: src.size, modifiedAt: src.mtime.toISOString() };
  return { entry, copied };
}

export async function backupMediaFiles(dir: string, onProgress: (progress: FileBackupProgress) => void, usesSameDisk: (source: string) => Promise<boolean>) {
  await backupDirectoryEntry(dir);
  const { files, unreadableFolders } = await discoverFiles();
  const progress: FileBackupProgress = { total: files.size, pending: files.size, copied: 0, failed: 0, unreadableFolders };
  onProgress({ ...progress });
  const entries = await readManifest(dir);
  await backupDirectoryEntry(path.join(dir, "files"), true);
  const canonicalDir = await fs.realpath(dir);
  const canonicalSources = new Map<string, Promise<string>>();
  for (const source of files) {
    try {
      const sourceDir = path.dirname(source);
      if (sharesSourceLocation(dir, sourceDir)) throw new Error("원본과 백업 폴더 위치가 겹칩니다.");
      let canonical = canonicalSources.get(sourceDir);
      if (!canonical) {
        canonical = fs.realpath(sourceDir);
        canonicalSources.set(sourceDir, canonical);
      }
      const realSource = await canonical;
      if (sharesSourceLocation(canonicalDir, realSource) || await usesSameDisk(realSource)) {
        throw new Error("원본과 백업 폴더 위치가 겹칩니다.");
      }
      const key = digest(process.platform === "win32" ? source.toLowerCase() : source).slice(0, 32);
      const { entry, copied } = await copyRevision(dir, source, key);
      const previous = entries[key];
      if (previous) {
        const history = previous.previousCopies ?? [];
        if (previous.backupPath !== entry.backupPath) {
          history.unshift({ backupPath: previous.backupPath, bytes: previous.bytes, modifiedAt: previous.modifiedAt });
        }
        if (history.length) entry.previousCopies = history.filter(copy => copy.backupPath !== entry.backupPath);
      }
      entries[key] = entry;
      progress.pending--;
      if (copied) progress.copied++;
    } catch {
      progress.failed++;
    }
    onProgress({ ...progress });
  }

  const tmp = path.join(dir, ".manifest.tmp");
  await fs.rm(tmp, { force: true });
  try {
    await fs.writeFile(tmp, JSON.stringify({ version: 1, files: entries }, null, 2), { flag: "wx", mode: 0o600 });
    await fs.rename(tmp, path.join(dir, manifestName));
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
  return progress;
}
