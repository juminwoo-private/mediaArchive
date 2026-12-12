import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";

const run = promisify(execFile);

// Score edges on a small luminance sample. Reject fades, blank frames and soft focus.
export async function usableFrame(jpeg: Buffer) {
  const pixels = await sharp(jpeg).resize(128, 72, { fit: "fill" }).greyscale().raw().toBuffer();
  let light = 0, edges = 0;
  for (let i = 0; i < pixels.length; i++) {
    light += pixels[i];
    if (i % 128 && i >= 128) edges += Math.abs(pixels[i] - pixels[i-1]) + Math.abs(pixels[i] - pixels[i-128]);
  }
  return light / pixels.length > 16 && light / pixels.length < 242 && edges / pixels.length > 6;
}

export async function extractCover(bin: string, file: string, duration: number | null) {
  for (const seconds of duration && duration > 0 ? [duration * .28, duration * .62] : [3, 0]) {
    try {
      const { stdout } = await run(bin, [
        "-nostdin", "-loglevel", "error", "-threads", "2", "-ss", seconds.toFixed(3),
        "-protocol_whitelist", "file", "-i", file, "-map", "0:v:0", "-frames:v", "1",
        "-vf", "scale=w=min(960\\,iw):h=min(960\\,ih):force_original_aspect_ratio=decrease",
        "-q:v", "3", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1",
      ], { encoding: "buffer", windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
      if (stdout.length && await usableFrame(stdout)) return stdout;
    } catch {
      continue;
    }
  }
  return null;
}

// Only one NAS read at a time. Bound both memory and pending requests.
type CoverCache = {
  cache: Map<string, { image: Buffer | null; until: number }>;
  pending: Map<string, Promise<Buffer | null>>;
  tail: Promise<void>;
};
// App routes may have separate module instances, including the manual retry endpoint.
const host = globalThis as typeof globalThis & { __archiveCovers?: CoverCache };
const shared: CoverCache = host.__archiveCovers ??= { cache: new Map(), pending: new Map(), tail: Promise.resolve() };
const { cache, pending } = shared;
export async function cachedCover(key: string, generate: () => Promise<Buffer | null>, retry = false) {
  const hit = cache.get(key);
  if (hit && (hit.image || !retry) && hit.until > Date.now()) return hit.image;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 20) return null;
  const job = shared.tail.then(generate).catch(() => null).then(image => {
    pending.delete(key);
    cache.delete(key);
    cache.set(key, { image, until: Date.now() + (image ? 3600000 : 60000) });
    while (cache.size > 96) cache.delete(cache.keys().next().value!);
    return image;
  });
  pending.set(key, job);
  shared.tail = job.then(() => {});
  return job;
}
