import fs from "node:fs/promises";
import { resolveMediaPath } from "@/lib/media-files";
import { isFolderReachable, isNetworkPath, probeFileSystem } from "@/lib/media-storage";

type StoredFileState = { kind: "present"; bytes: number; modifiedAt?: string } | { kind: "missing" | "unavailable" };
type FileState = StoredFileState | { kind: "link" };

export function networkShareRoot(value: string): string | null {
  if (!isNetworkPath(value)) return null;
  const unc = value.replaceAll("/", "\\");
  const match = /^(?:\\\\\?\\UNC\\|\\\\)([^\\]+)\\([^\\]+)/i.exec(unc);
  if (!match || /^[?.]$/.test(match[1])) return null;
  return `\\\\${match[1]}\\${match[2]}\\`;
}

export async function inspectFile(pathname: string, includeModifiedAt = false): Promise<StoredFileState> {
  const result = await probeFileSystem(fs.stat(pathname).then((stat): StoredFileState =>
    stat.isFile() ? { kind: "present", bytes: stat.size, ...(includeModifiedAt ? { modifiedAt: stat.mtime.toISOString() } : {}) } : { kind: "missing" },
  (error: NodeJS.ErrnoException): StoredFileState => ({ kind: error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "unavailable" })));
  return result ?? { kind: "unavailable" };
}

/**
 * 공유 루트(NAS)에 닿는지 먼저 본다. 하위 폴더가 사라져도 NAS는 연결되어 있을 수 있다.
 * 결과는 요청끼리 20초 동안 나눠 쓴다(isFolderReachable) — 끊긴 NAS를 요청마다 다시 확인하면 확인마다 작업 칸을 약 21초씩 붙잡는다
 */
export function mediaFileInspector() {
  const reachable = (pathname: string) => {
    const share = networkShareRoot(pathname);
    if (!share) return Promise.resolve(!isNetworkPath(pathname));
    return isFolderReachable(share);
  };
  return {
    reachable,
    async inspect(storedPath: string, includeModifiedAt = false): Promise<FileState> {
      if (!storedPath.trim() || /^https?:\/\//i.test(storedPath)) return { kind: "link" };
      const full = resolveMediaPath(storedPath);
      return await reachable(full) ? inspectFile(full, includeModifiedAt) : { kind: "unavailable" };
    },
  };
}

export async function inspectInBatches<T, R>(values: readonly T[], inspect: (value: T) => Promise<R>) {
  const results: R[] = [];
  for (let offset = 0; offset < values.length; offset += 16) {
    results.push(...await Promise.all(values.slice(offset, offset + 16).map(inspect)));
  }
  return results;
}
