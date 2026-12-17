// 밖에서 볼 때 쓰는 720p H.264 사본 (서버 전용).
// 원본(4K AV1·VP9 .mkv 등)은 휴대폰이 풀지 못하거나 회선이 못 따라가 끊기므로, 처음 재생할 때
// 영상과 같은 폴더에 `영상이름.720p.mp4`를 하나씩 만들어 둔다. 다 만들어지면 플레이어가 골라 쓴다.
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { findFfmpeg } from "@/lib/downloader";
import { AUDIO_EXTENSIONS, lowQualityPath, resolveMediaPath } from "@/lib/media-files";
import { scheduleWork } from "@/lib/background-work";
import { probeFileSystem } from "@/lib/media-storage";

export const LOW_QUALITY_HEIGHT = 720;
const MAX_PENDING_TRANSCODES = 10;

export type LowQualityStatus = "ready" | "pending" | "unavailable";

interface TranscodeMedia {
  id: string;
  filePath: string;
}

// 만드는 중인 영상, 만들 필요가 없거나 실패한 영상(이번 서버 실행 동안 다시 시도하지 않음).
// 그래픽카드를 오래 붙잡지 않도록 한 번에 하나씩 만든다
const globalTranscode = globalThis as unknown as {
  __mediaTranscode?: { pending: Set<string>; skipped: Set<string>; chain: Promise<void> };
};
const state = globalTranscode.__mediaTranscode ??= { pending: new Set(), skipped: new Set(), chain: Promise.resolve() };

const LOW_QUALITY_CACHE_TTL_MS = 15_000;
const LOW_QUALITY_CACHE_MAX_ENTRIES = 256;
const lowQualityCache = new Map<string, { value: boolean; at: number }>();
const lowQualityPending = new Map<string, Promise<boolean>>();

function lowQualityCacheKey(targetPath: string) {
  const normalized = path.resolve(targetPath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function setLowQualityCache(key: string, value: boolean) {
  lowQualityCache.delete(key);
  lowQualityCache.set(key, { value, at: Date.now() });
  while (lowQualityCache.size > LOW_QUALITY_CACHE_MAX_ENTRIES) {
    const oldest = lowQualityCache.keys().next().value;
    if (oldest === undefined) break;
    lowQualityCache.delete(oldest);
  }
}

export const hasLowQuality = (filePath: string | null | undefined) => Boolean(filePath) && fs.existsSync(lowQualityPath(filePath!));

export async function hasLowQualityAsync(filePath: string | null | undefined): Promise<boolean> {
  if (!filePath) return false;
  const target = lowQualityPath(filePath);
  const key = lowQualityCacheKey(target);
  const cached = lowQualityCache.get(key);
  if (cached && Date.now() - cached.at < LOW_QUALITY_CACHE_TTL_MS) return cached.value;

  const pending = lowQualityPending.get(key);
  if (pending) return pending;

  const work = probeFileSystem(fs.promises.access(target).then(() => true, () => false))
    .then(exists => {
      if (exists === null) return false;
      setLowQualityCache(key, exists);
      return exists;
    })
    .finally(() => {
      lowQualityPending.delete(key);
    });
  lowQualityPending.set(key, work);
  return work;
}

/** 720p 사본이 없으면 만들기를 대기열에 넣는다 */
export function requestLowQuality(media: TranscodeMedia, retry = false): LowQualityStatus {
  if (hasLowQuality(media.filePath)) return "ready";
  const videoPath = media.filePath ? resolveMediaPath(media.filePath) : "";
  const ffmpeg = findFfmpeg();
  if (!videoPath || AUDIO_EXTENSIONS.has(path.extname(videoPath).toLowerCase()) || !fs.existsSync(videoPath) || !ffmpeg) return "unavailable";
  if (retry) state.skipped.delete(media.id);
  if (state.skipped.has(media.id)) return "unavailable";
  if (state.pending.has(media.id)) return "pending";
  if (state.pending.size >= MAX_PENDING_TRANSCODES) return "unavailable";

  state.pending.add(media.id);
  const outPath = lowQualityPath(media.filePath);
  state.chain = state.chain
    .then(async () => {
      const info = await probeVideo(ffmpeg, videoPath);
      if (!info || isAlreadyLight(info)) {
        state.skipped.add(media.id);
        return;
      }
      await scheduleWork(`transcode:${media.id}`, "720p 변환", () => buildLowQuality(ffmpeg, videoPath, outPath, info));
      // 만드는 동안 영상이 지워졌으면 사본도 남기지 않는다
      if (!fs.existsSync(videoPath)) {
        fs.rmSync(outPath, { force: true });
        lowQualityCache.delete(lowQualityCacheKey(outPath));
      } else {
        setLowQualityCache(lowQualityCacheKey(outPath), fs.existsSync(outPath));
      }
    })
    .catch(error => {
      state.skipped.add(media.id);
      console.error("[transcode] failed:", media.id, error instanceof Error ? error.message : error);
    })
    .finally(() => { state.pending.delete(media.id); });
  return "pending";
}

interface VideoInfo {
  codec: string;
  format: string;
  width: number;
  height: number;
}

/** ffmpeg -i 출력에서 컨테이너·코덱·해상도를 읽는다 (lib/media-probe.ts와 같은 방식) */
function probeVideo(ffmpeg: string, videoPath: string): Promise<VideoInfo | null> {
  return new Promise(resolve => {
    const child = spawn(ffmpeg, ["-hide_banner", "-i", videoPath], { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    const finish = () => {
      const format = stderr.match(/Input #0, ([^ ]+?),? from/)?.[1] ?? "";
      const video = stderr.match(/Stream #[^\n]*Video: (\w+)[^\n]*?\b(\d{2,5})x(\d{2,5})\b/);
      resolve(video ? { format, codec: video[1], width: Number(video[2]), height: Number(video[3]) } : null);
    };
    child.on("close", finish);
    child.on("error", () => resolve(null));
  });
}

/** 이미 720p 이하 H.264 mp4면 어느 기기에서나 원본을 그대로 보면 된다 */
const isAlreadyLight = (info: VideoInfo) =>
  info.codec === "h264" && info.format.includes("mp4") && Math.min(info.width, info.height) <= LOW_QUALITY_HEIGHT;

const VIDEO_BITRATE = ["-maxrate", "4M", "-bufsize", "8M"];

/** 그래픽카드로 풀고 만들기 → 그래픽카드로 만들기만 → CPU 순서로 시도한다 (4K AV1 기준 1.8배속 / 0.5배속 / 0.5배속) */
function encodeMethods(info: VideoInfo) {
  // 세로 영상은 가로를 720으로 맞춘다. 이미 작으면 크기는 그대로 두고 형식만 바꾼다
  const needsScale = Math.min(info.width, info.height) > LOW_QUALITY_HEIGHT;
  const size = info.width >= info.height ? `-2:${LOW_QUALITY_HEIGHT}` : `${LOW_QUALITY_HEIGHT}:-2`;
  const cpuFilter = `${needsScale ? `scale=${size},` : ""}format=yuv420p`;
  const nvenc = ["-c:v", "h264_nvenc", "-preset", "p4", "-profile:v", "high", "-b:v", "3M", ...VIDEO_BITRATE];
  return [
    { input: ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"], filter: `scale_cuda=${needsScale ? `${size}:` : ""}format=yuv420p`, encoder: nvenc },
    { input: [], filter: cpuFilter, encoder: nvenc },
    { input: [], filter: cpuFilter, encoder: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", ...VIDEO_BITRATE] },
  ];
}

async function buildLowQuality(ffmpeg: string, videoPath: string, outPath: string, info: VideoInfo): Promise<void> {
  // 그래픽카드가 없거나 그 코덱을 풀지 못하면 ffmpeg가 곧바로 실패하므로 다음 방식으로 넘어간다
  let lastError: unknown;
  for (const method of encodeMethods(info)) {
    try {
      await runFfmpeg(ffmpeg, videoPath, outPath, method);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function runFfmpeg(ffmpeg: string, videoPath: string, outPath: string, method: { input: string[]; filter: string; encoder: string[] }): Promise<void> {
  const tempPath = outPath.replace(/\.mp4$/, ".part.mp4");
  const args = [
    "-y", "-hide_banner", "-loglevel", "error", ...method.input, "-i", videoPath,
    "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-vf", method.filter, ...method.encoder,
    "-c:a", "aac", "-b:a", "128k", "-ac", "2",
    // 앞부분에 색인을 두어 다 받기 전에도 재생·위치 이동이 된다
    "-movflags", "+faststart", tempPath,
  ];
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { windowsHide: true });
    // 영상을 만드는 동안에도 서버·다른 프로그램이 느려지지 않도록 우선순위를 낮춘다
    try { if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let stderr = "";
    proc.stderr?.on("data", (d: Buffer) => { stderr = (stderr + d.toString()).slice(-400); });
    proc.on("error", reject);
    proc.on("close", code => {
      if (code === 0 && fs.existsSync(tempPath)) {
        fs.renameSync(tempPath, outPath);
        resolve();
      } else {
        fs.rmSync(tempPath, { force: true });
        reject(new Error(`ffmpeg exit ${code}: ${stderr}`));
      }
    });
  });
}
