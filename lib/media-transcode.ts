// 밖에서 볼 때 쓰는 가벼운 H.264 사본 (서버 전용).
// 원본(4K AV1·VP9 .mkv 등)은 휴대폰이 풀지 못하거나 회선이 못 따라가 끊기므로, 처음 재생할 때
// 영상과 같은 폴더에 `영상이름.720p.mp4`를 하나씩 만들어 둔다. 다 만들어지면 플레이어가 골라 쓴다.
// 720p도 끊기면(또는 480p를 직접 고르면) 그 영상만 `영상이름.480p.mp4`를 더 만든다 (약 1.2Mbps, 720p의 40%).
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { findFfmpeg } from "@/lib/downloader";
import { AUDIO_EXTENSIONS, lowQualityPath, resolveMediaPath, type LowQualityHeight } from "@/lib/media-files";
import { scheduleWork } from "@/lib/background-work";
import { probeFileSystem } from "@/lib/media-storage";

const MAX_PENDING_TRANSCODES = 10;

/** 높이별 화질. 480p는 끊기는 회선용이라 속도를 크게 낮추고 소리도 조금 줄인다 */
const TIERS: Record<LowQualityHeight, { bitrate: string; maxrate: string; bufsize: string; crf: string; audio: string; label: string }> = {
  720: { bitrate: "3M", maxrate: "4M", bufsize: "8M", crf: "23", audio: "128k", label: "720p 변환" },
  480: { bitrate: "1M", maxrate: "1.5M", bufsize: "3M", crf: "26", audio: "96k", label: "480p 변환" },
};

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

export async function hasLowQualityAsync(filePath: string | null | undefined, height: LowQualityHeight = 720): Promise<boolean> {
  if (!filePath) return false;
  const target = lowQualityPath(filePath, height);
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

/** 사본이 없으면 만들기를 대기열에 넣는다 (사본·원본은 NAS에 있을 수 있어 비동기로 짧게 확인) */
export async function requestLowQuality(media: TranscodeMedia, retry = false, height: LowQualityHeight = 720): Promise<LowQualityStatus> {
  if (await hasLowQualityAsync(media.filePath, height)) return "ready";
  const videoPath = media.filePath ? resolveMediaPath(media.filePath) : "";
  const ffmpeg = findFfmpeg();
  if (!videoPath || AUDIO_EXTENSIONS.has(path.extname(videoPath).toLowerCase()) || !ffmpeg
    || !await probeFileSystem(fs.promises.access(videoPath).then(() => true, () => false))) return "unavailable";
  // 720p는 영상 id 그대로(예전 작업 이름과 같게), 480p는 높이를 붙여 따로 센다
  const key = height === 720 ? media.id : `${media.id}:${height}`;
  if (retry) state.skipped.delete(key);
  if (state.skipped.has(key)) return "unavailable";
  if (state.pending.has(key)) return "pending";
  if (state.pending.size >= MAX_PENDING_TRANSCODES) return "unavailable";

  state.pending.add(key);
  const outPath = lowQualityPath(media.filePath, height);
  state.chain = state.chain
    .then(async () => {
      // 480p는 720p 사본이 있으면 그것을 줄인다 (4K AV1 원본을 다시 푸는 것보다 훨씬 빠르다)
      const source = height !== 720 && await hasLowQualityAsync(media.filePath) ? lowQualityPath(media.filePath) : videoPath;
      const info = await probeVideo(ffmpeg, source);
      if (!info || isAlreadyLight(info, height)) {
        state.skipped.add(key);
        return;
      }
      await scheduleWork(`transcode:${media.id}${height === 720 ? "" : `:${height}`}`, TIERS[height].label, () => buildLowQuality(ffmpeg, source, outPath, info, height));
      // 만드는 동안 영상이 지워졌으면 사본도 남기지 않는다
      if (!fs.existsSync(videoPath)) {
        fs.rmSync(outPath, { force: true });
        lowQualityCache.delete(lowQualityCacheKey(outPath));
      } else {
        setLowQualityCache(lowQualityCacheKey(outPath), fs.existsSync(outPath));
      }
    })
    .catch(error => {
      state.skipped.add(key);
      console.error("[transcode] failed:", key, error instanceof Error ? error.message : error);
    })
    .finally(() => { state.pending.delete(key); });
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

/**
 * 만들 필요가 없는 영상. 720p: 이미 720p 이하 H.264 mp4면 어느 기기에서나 원본을 그대로 보면 된다.
 * 480p: 원본이 480p 이하면 720p 사본(또는 원본)이 이미 그 크기라 더 줄일 게 없다
 */
const isAlreadyLight = (info: VideoInfo, height: LowQualityHeight) => Math.min(info.width, info.height) <= height
  && (height !== 720 || (info.codec === "h264" && info.format.includes("mp4")));

/** 그래픽카드로 풀고 만들기 → 그래픽카드로 만들기만 → CPU 순서로 시도한다 (4K AV1 기준 1.8배속 / 0.5배속 / 0.5배속) */
function encodeMethods(info: VideoInfo, height: LowQualityHeight) {
  const tier = TIERS[height];
  const limit = ["-maxrate", tier.maxrate, "-bufsize", tier.bufsize];
  // 세로 영상은 가로를 높이 값에 맞춘다. 이미 작으면 크기는 그대로 두고 형식만 바꾼다
  const needsScale = Math.min(info.width, info.height) > height;
  const size = info.width >= info.height ? `-2:${height}` : `${height}:-2`;
  const cpuFilter = `${needsScale ? `scale=${size},` : ""}format=yuv420p`;
  const nvenc = ["-c:v", "h264_nvenc", "-preset", "p4", "-profile:v", "high", "-b:v", tier.bitrate, ...limit];
  return [
    { input: ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"], filter: `scale_cuda=${needsScale ? `${size}:` : ""}format=yuv420p`, encoder: nvenc, audio: tier.audio },
    { input: [], filter: cpuFilter, encoder: nvenc, audio: tier.audio },
    { input: [], filter: cpuFilter, encoder: ["-c:v", "libx264", "-preset", "veryfast", "-crf", tier.crf, ...limit], audio: tier.audio },
  ];
}

async function buildLowQuality(ffmpeg: string, videoPath: string, outPath: string, info: VideoInfo, height: LowQualityHeight): Promise<void> {
  // 그래픽카드가 없거나 그 코덱을 풀지 못하면 ffmpeg가 곧바로 실패하므로 다음 방식으로 넘어간다
  let lastError: unknown;
  for (const method of encodeMethods(info, height)) {
    try {
      await runFfmpeg(ffmpeg, videoPath, outPath, method);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function runFfmpeg(ffmpeg: string, videoPath: string, outPath: string, method: { input: string[]; filter: string; encoder: string[]; audio: string }): Promise<void> {
  const tempPath = outPath.replace(/\.mp4$/, ".part.mp4");
  const args = [
    "-y", "-hide_banner", "-loglevel", "error", ...method.input, "-i", videoPath,
    "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-vf", method.filter, ...method.encoder,
    "-c:a", "aac", "-b:a", method.audio, "-ac", "2",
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
