import { observeWork } from "@/lib/background-work";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { resolveMediaPath } from "@/lib/media-files";
import { isNetworkPath, probeFileSystem } from "@/lib/media-storage";
import { findFfmpeg } from "@/lib/downloader";
import { cachedCover, extractCover } from "@/lib/quality-cover";

type Source = { id: string; filePath: string; durationSec: number | null; fileSize: number | null; isHidden: boolean };
const cacheDirectory = path.join(/* turbopackIgnore: true */ process.env.LOCALAPPDATA || homedir(), ".media-archive", "quality-covers-v1");
const sourceChecks = new Map<string, Promise<string | null>>();

function sourceVersionCacheKey(file: string) {
  const normalized = path.resolve(file);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function sourceVersion(file: string) {
  const key = sourceVersionCacheKey(file);
  const pending = sourceChecks.get(key);
  if (pending) return pending;
  if (sourceChecks.size >= 20) return Promise.resolve(null);
  // A replacement can keep the same path and size. Recheck the source after
  // every completed probe, and keep timed-out NAS probes counted until settled.
  const check = stat(/* turbopackIgnore: true */ file, { bigint: true }).then(info => info.isFile()
    ? [info.size, info.mtimeNs, info.ctimeNs, info.ino].join(":")
    : null, () => null).finally(() => sourceChecks.delete(key));
  const work = probeFileSystem(check);
  sourceChecks.set(key, work);
  return work;
}

export async function generateMediaCover(media: Source, retry = false) {
  if (!media.filePath || !/\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(media.filePath)) return null;
  const file = resolveMediaPath(media.filePath);
  if (!path.isAbsolute(file)) return null;
  const version = await sourceVersion(file);
  if (!version) return null;
  const canPersist = media.isHidden === false;
  const key = JSON.stringify([media.id, file, media.fileSize, media.durationSec, version, canPersist]);
  return cachedCover(key, () => observeWork("cover:" + media.id, "대표 이미지 생성", async () => {
    const bin = findFfmpeg();
    return bin ? extractCover(bin, file, media.durationSec) : null;
  }, result => !result), retry, canPersist ? cacheDirectory : undefined);
}

let prewarming = false;
export async function prewarmDownloadedCover(media: Source) {
  if (prewarming || media.isHidden !== false) return;
  prewarming = true;
  try {
    if (!isNetworkPath(resolveMediaPath(media.filePath))) await generateMediaCover(media);
  } catch {
    // Cover generation is optional after a successful download.
  } finally {
    prewarming = false;
  }
}
