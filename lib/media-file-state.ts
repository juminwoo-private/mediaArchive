import fs from "node:fs/promises";
import { resolveMediaPath } from "@/lib/media-files";
import { isNetworkPath, probeFileSystem } from "@/lib/media-storage";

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

/** 공유 루트는 한 검사에서 한 번만 확인한다. 하위 폴더가 사라져도 NAS는 연결되어 있을 수 있다. */
export function mediaFileInspector() {
  const shares = new Map<string, Promise<boolean>>();
  const reachable = (pathname: string) => {
    const share = networkShareRoot(pathname);
    if (!share) return Promise.resolve(!isNetworkPath(pathname));
    const key = share.toLowerCase();
    let probe = shares.get(key);
    if (!probe) {
      probe = probeFileSystem(fs.stat(share).then(stat => stat.isDirectory(), () => false)).then(Boolean);
      shares.set(key, probe);
    }
    return probe;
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
