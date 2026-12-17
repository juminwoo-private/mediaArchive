import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { getMediaBackupStatus } from "@/lib/media-backup-service";
import { resolveMediaPath } from "@/lib/media-files";
import { probeFileSystem } from "@/lib/media-storage";

const MANIFEST_LIMIT = 32 * 1024 * 1024;

async function readManifestFile(filename: string, limit: number) {
  // 파일 검사만 실행한다. 크기를 제한하고 일반 파일만 읽는다.
  const entry = await fs.lstat(filename);
  if (!entry.isFile() || entry.size > limit) return null;
  const file = await fs.open(filename, "r");
  try {
    const buffer = Buffer.alloc(Math.min(entry.size, limit));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return offset === buffer.length ? buffer.subarray(0, offset) : null;
  } finally {
    await file.close();
  }
}

type Manifest = Record<string, { bytes?: unknown; modifiedAt?: unknown; backupPath?: unknown }>;
type Coverage = { state: "available"; files: Manifest; folder: string } | { state: "unconfigured" | "unavailable" };
let latestCoverage: { folder: string; lastAttempt: string | null; at: number; value: Promise<Coverage> } | undefined;

export async function inspectCoverage(): Promise<Coverage> {
  const { backupFolder, lastAttempt, lastSuccess } = await getMediaBackupStatus();
  if (!backupFolder) return { state: "unconfigured" };
  if (latestCoverage?.folder === backupFolder && latestCoverage.lastAttempt === lastAttempt && Date.now() - latestCoverage.at < 20_000) {
    return latestCoverage.value;
  }
  const value = probeFileSystem((async (): Promise<Coverage> => {
    try {
      // Atomic manifest writes mean a previous file can still be read while a backup runs.
      const buffer = await readManifestFile(path.join(backupFolder, "manifest.json"), MANIFEST_LIMIT);
      const data = buffer ? JSON.parse(buffer.toString("utf8")) : null;
      if (data?.version === 1 && data.files && typeof data.files === "object" && !Array.isArray(data.files)) {
        return { state: "available", files: data.files, folder: backupFolder };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && !lastSuccess &&
        await fs.stat(backupFolder).then(stat => stat.isDirectory(), () => false)) return { state: "available", files: {}, folder: backupFolder };
    }
    return { state: "unavailable" };
  })()).then(result => result ?? { state: "unavailable" } as const);
  latestCoverage = { folder: backupFolder, lastAttempt, at: Date.now(), value };
  return value;
}

export function manifestKey(storedPath: string) {
  const source = path.resolve(resolveMediaPath(storedPath));
  return createHash("sha256").update(process.platform === "win32" ? source.toLowerCase() : source).digest("hex").slice(0, 32);
}

const pendingBackupChecks = new Map<string, Promise<boolean>>();

export async function verifyBackupCopy(
  coverage: Coverage,
  storedPath: string,
  file: { bytes: number; modifiedAt?: string },
): Promise<boolean> {
  if (coverage.state !== "available" || !file.bytes || !file.modifiedAt) return false;
  const key = manifestKey(storedPath);
  const entry = coverage.files[key];
  if (entry?.bytes !== file.bytes || entry.modifiedAt !== file.modifiedAt || typeof entry.backupPath !== "string") return false;
  const prefix = `files/${key}/`;
  if (!entry.backupPath.startsWith(prefix) || !/^[a-f0-9]{24}(?:\.[^/\\:]+)?$/.test(entry.backupPath.slice(prefix.length))) return false;
  const checkKey = `${coverage.folder}\0${entry.backupPath}\0${file.bytes}`;
  const pending = pendingBackupChecks.get(checkKey);
  if (pending) return pending;

  const work = probeFileSystem(
    fs.lstat(path.join(coverage.folder, entry.backupPath))
      .then(stat => stat.isFile() && stat.size === file.bytes, () => false),
  )
    .then(result => result ?? false)
    .finally(() => { pendingBackupChecks.delete(checkKey); });
  pendingBackupChecks.set(checkKey, work);
  return work;
}
