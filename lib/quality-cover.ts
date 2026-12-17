import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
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
const MAX_DISK_ENTRIES = 256;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const DISK_COVER_TTL = 30 * 24 * 60 * 60 * 1000;

function diskCoverPath(directory: string, key: string) {
  const digest = createHash("sha256").update(key).digest("hex");
  return path.join(/* turbopackIgnore: true */ directory, `${digest}.jpg`);
}

async function readDiskCover(file: string) {
  try {
    const info = await stat(/* turbopackIgnore: true */ file);
    if (!info.isFile() || !info.size || info.size > MAX_COVER_BYTES || Date.now() - info.mtimeMs > DISK_COVER_TTL) return null;
    return await readFile(/* turbopackIgnore: true */ file);
  } catch {
    return null;
  }
}

async function writeDiskCover(directory: string, file: string, image: Buffer) {
  if (!image.length || image.length > MAX_COVER_BYTES) return;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await mkdir(/* turbopackIgnore: true */ directory, { recursive: true, mode: 0o700 });
    await writeFile(/* turbopackIgnore: true */ temporary, image, { flag: "wx", mode: 0o600 });
    await rename(/* turbopackIgnore: true */ temporary, /* turbopackIgnore: true */ file);
    const files = await readdir(/* turbopackIgnore: true */ directory);
    const covers = await Promise.all(files.filter(name => /^[a-f\d]{64}\.jpg(?:\.[a-f\d-]{36}\.tmp)?$/.test(name)).map(async name => {
      const entry = path.join(/* turbopackIgnore: true */ directory, name);
      const info = await stat(/* turbopackIgnore: true */ entry).catch(() => null);
      return { entry, info, temporary: name.endsWith(".tmp") };
    }));
    const now = Date.now();
    const published = covers.filter(({ info, temporary }) => info?.isFile() && !temporary)
      .sort((a, b) => b.info!.mtimeMs - a.info!.mtimeMs);
    const expired = published.filter(({ info }, index) => index >= MAX_DISK_ENTRIES || now - info!.mtimeMs > DISK_COVER_TTL);
    const abandoned = covers.filter(({ info, temporary }) => temporary && info?.isFile() && now - info.mtimeMs > 3600000);
    await Promise.all([...expired, ...abandoned].map(({ entry }) => unlink(/* turbopackIgnore: true */ entry).catch(() => {})));
  } catch {
    // The in-memory cache still works if local storage is unavailable.
  } finally {
    await unlink(/* turbopackIgnore: true */ temporary).catch(() => {});
  }
}

export async function cachedCover(key: string, generate: () => Promise<Buffer | null>, retry = false, directory?: string) {
  const hit = cache.get(key);
  if (hit && (hit.image || !retry) && hit.until > Date.now()) return hit.image;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 20) return null;
  const job = (async () => {
    const file = directory && diskCoverPath(directory, key);
    const diskHit = file && await readDiskCover(file);
    if (diskHit) return diskHit;
    const work = shared.tail.then(async () => {
      const image = await generate();
      if (image && file && directory) await writeDiskCover(directory, file, image);
      return image;
    }).catch(() => null);
    shared.tail = work.then(() => {});
    return work;
  })().then(image => {
    pending.delete(key);
    cache.delete(key);
    cache.set(key, { image, until: Date.now() + (image ? 3600000 : 60000) });
    while (cache.size > 96) cache.delete(cache.keys().next().value!);
    return image;
  });
  pending.set(key, job);
  return job;
}
