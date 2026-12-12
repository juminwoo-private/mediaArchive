import { observeWork } from "@/lib/background-work";
import path from "node:path";
import { resolveMediaPath } from "@/lib/media-files";
import { findFfmpeg } from "@/lib/downloader";
import { cachedCover, extractCover } from "@/lib/quality-cover";

type Source = { id: string; filePath: string; durationSec: number | null; fileSize: number | null };
export function generateMediaCover(media: Source, retry = false) {
  if (!media.filePath || !/\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(media.filePath)) return null;
  const file = resolveMediaPath(media.filePath);
  if (!path.isAbsolute(file)) return null;
  const key = [media.id, file, media.fileSize, media.durationSec].join("|");
  return cachedCover(key, () => observeWork("cover:" + media.id, "대표 이미지 생성", async () => {
    const bin = findFfmpeg();
    return bin ? extractCover(bin, file, media.durationSec) : null;
  }, result => !result), retry);
}
