// 밖에서 볼 때 쓰는 가벼운 H.264 사본 (서버 전용).
// 원본(4K AV1·VP9 .mkv 등)은 휴대폰이 풀지 못하거나 회선이 못 따라가 끊기므로, 처음 재생할 때
// 영상과 같은 폴더에 `영상이름.720p.mp4`를 하나씩 만들어 둔다. 다 만들어지면 플레이어가 골라 쓴다.
// 720p도 끊기면(또는 480p를 직접 고르면) 그 영상만 `영상이름.480p.mp4`를 더 만든다 (약 1.2Mbps, 720p의 40%).
// 음성만 듣기를 켜면 그 영상만 소리 파일 `영상이름.audio.m4a`를 만든다 (AAC 128kbps, 720p의 1/24).
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { findFfmpeg } from "@/lib/downloader";
import { AUDIO_EXTENSIONS, audioOnlyPath, lowQualityPath, mediaCopyPaths, partPath, publishPart, resolveMediaPath, type LowQualityHeight } from "@/lib/media-files";
import { observeWork, scheduleWork } from "@/lib/background-work";
import { probeFileSystem } from "@/lib/media-storage";

const MAX_PENDING_TRANSCODES = 10;

/**
 * 높이별 화질. 480p는 끊기는 회선용이라 속도를 크게 낮추고 소리도 조금 줄인다.
 * 움직임이 많은 영상은 평균이 상한까지 차오르므로(-cq를 쓰면 -b:v 목표는 무시된다) 상한이 곧 필요한 회선 속도다
 */
const TIERS: Record<LowQualityHeight, { maxrateKbps: number; crf: string; audio: string; label: string }> = {
  720: { maxrateKbps: 3000, crf: "23", audio: "128k", label: "720p 변환" },
  480: { maxrateKbps: 1000, crf: "26", audio: "96k", label: "480p 변환" },
};

/** 이미 호환되는 1080p 이하 H.264 MP4 원본이 이 비트레이트 이하면 720p 사본을 만들지 않는다 */
const LIGHT_720P_MAX_KBPS = 3000;
/** 아주 작은 테스트·초단편 클립이 아닌 실제 영상에서만 변환 결과 크기 역전을 차단한다 */
const SIZE_GUARD_MIN_SOURCE_BYTES = 512 * 1024;

export type LowQualityStatus = "ready" | "pending" | "unavailable" | "busy";

interface TranscodeMedia {
  id: string;
  filePath: string;
}

// 만드는 중인 영상, 만들 필요가 없거나 실패한 영상(이번 서버 실행 동안 다시 시도하지 않음).
// 그래픽카드를 오래 붙잡지 않도록 화질 사본은 한 번에 하나씩 만든다.
// 소리 파일은 몇 초짜리라 몇 분 걸리는 화질 변환 뒤에 밀리지 않게 따로 줄을 선다 (audioChain):
// 화면을 끈 채 듣다가 다음 영상으로 넘어갈 때 그 소리 파일이 제때 있어야 끊기지 않는다
interface TranscodeState {
  pending: Set<string>;
  skipped: Map<string, string>;
  chain: Promise<void>;
  audioChain?: Promise<void>;
  lowQualityCache?: Map<string, { value: boolean; at: number }>;
  lowQualityPending?: Map<string, Promise<boolean>>;
}
const globalTranscode = globalThis as unknown as { __mediaTranscode?: TranscodeState };
const state: TranscodeState = globalTranscode.__mediaTranscode ??= {
  pending: new Set(),
  skipped: new Map(),
  chain: Promise.resolve(),
};
if (!(state.skipped instanceof Map)) state.skipped = new Map();
state.audioChain ??= Promise.resolve();
const AUDIO_SUFFIX = ":audio";

const LOW_QUALITY_CACHE_TTL_MS = 15_000;
const LOW_QUALITY_CACHE_MAX_ENTRIES = 256;
const lowQualityCache = state.lowQualityCache ??= new Map<string, { value: boolean; at: number }>();
const lowQualityPending = state.lowQualityPending ??= new Map<string, Promise<boolean>>();

function normalizedPathKey(filePath: string) {
  const normalized = path.resolve(resolveMediaPath(filePath));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** 영상 파일이 교체·삭제·링크 전환되었을 때 사본 캐시와 건너뜀 상태를 무효화한다 */
export function invalidateTranscodeState(mediaId?: string, filePath?: string | null) {
  if (mediaId) {
    for (const suffix of ["", ":480", AUDIO_SUFFIX]) {
      state.skipped.delete(mediaId + suffix);
    }
  }
  if (filePath) {
    for (const copy of mediaCopyPaths(filePath)) {
      lowQualityCache.delete(lowQualityCacheKey(copy));
    }
  }
}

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
  return filePath ? hasCopy(lowQualityPath(filePath, height)) : false;
}

export async function hasAudioOnlyAsync(filePath: string | null | undefined): Promise<boolean> {
  return filePath ? hasCopy(audioOnlyPath(filePath)) : false;
}

/** 사본 파일이 있는지 (NAS에 있을 수 있어 비동기로 짧게 확인하고 15초 기억) */
async function hasCopy(target: string): Promise<boolean> {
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

/** 화질 사본(720p·480p)이 없으면 만들기를 대기열에 넣는다 */
export function requestLowQuality(media: TranscodeMedia, retry = false, height: LowQualityHeight = 720): Promise<LowQualityStatus> {
  // 720p는 영상 id 그대로(예전 작업 이름과 같게), 480p는 높이를 붙여 따로 센다
  return queueCopy(media, retry, {
    suffix: height === 720 ? "" : `:${height}`,
    label: TIERS[height].label,
    target: filePath => lowQualityPath(filePath, height),
    plan: async (ffmpeg, videoPath) => {
      // 480p는 720p 사본이 있으면 그것을 줄인다 (4K AV1 원본을 다시 푸는 것보다 훨씬 빠르다)
      const source = height !== 720 && await hasLowQualityAsync(media.filePath) ? lowQualityPath(media.filePath) : videoPath;
      const info = await probeMedia(ffmpeg, source);
      if (!info.video || isAlreadyLight(info.video, info.format, height, info.audio)) return null;
      const video = info.video;
      const universalSource = isUniversalH264Mp4(video, info.format, info.audio);
      return outPath => buildLowQuality(ffmpeg, source, outPath, video, height, {
        universalSource,
        sourceBytes: info.sizeBytes,
      });
    },
  });
}

/** 음성만 듣기 소리 파일이 없으면 만들기를 대기열에 넣는다 */
export function requestAudioOnly(media: TranscodeMedia, retry = false): Promise<LowQualityStatus> {
  return queueCopy(media, retry, {
    suffix: AUDIO_SUFFIX,
    label: "소리 파일 만들기",
    target: audioOnlyPath,
    plan: async (ffmpeg, videoPath) => {
      // 720p 사본이 있으면 그 소리(AAC 128k)를 그대로 옮겨 담는다: 다시 압축하지 않아 몇 초면 끝난다
      const source = await hasLowQualityAsync(media.filePath) ? lowQualityPath(media.filePath) : videoPath;
      const info = await probeMedia(ffmpeg, source);
      if (!info.audio) return null; // 소리 없는 영상
      const copy = info.audio === "aac";
      return outPath => runFfmpeg(ffmpeg, outPath, [
        "-i", source, "-map", "0:a:0", "-vn", "-sn", "-dn",
        ...(copy ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k", "-ac", "2"]),
      ]);
    },
  });
}

interface CopyJob {
  /** 작업 이름 `transcode:영상id` 뒤에 붙는 말 (작업 센터 다시 시도가 이것으로 종류를 안다) */
  suffix: string;
  label: string;
  /** 영상 경로 → 사본 경로 */
  target: (filePath: string) => string;
  /** 원본을 보고 만드는 방법을 정한다. null이면 만들 필요가 없거나 만들 수 없다 */
  plan: (ffmpeg: string, videoPath: string) => Promise<((outPath: string) => Promise<void>) | null>;
}

/** 사본이 없으면 만들기를 대기열에 넣는다 (사본·원본은 NAS에 있을 수 있어 비동기로 짧게 확인) */
async function queueCopy(media: TranscodeMedia, retry: boolean, job: CopyJob): Promise<LowQualityStatus> {
  if (!media.filePath) return "unavailable";
  const outPath = job.target(media.filePath);
  if (await hasCopy(outPath)) return "ready";
  const videoPath = resolveMediaPath(media.filePath);
  const ffmpeg = findFfmpeg();
  if (!videoPath || AUDIO_EXTENSIONS.has(path.extname(videoPath).toLowerCase()) || !ffmpeg) return "unavailable";
  const readable = await probeFileSystem(fs.promises.access(videoPath).then(() => true, () => false));
  // NAS가 제때 답하지 않은 것(null)은 만들 수 없는 영상이 아니므로, 재생 화면이 잠시 뒤 다시 물어보게 한다
  if (readable === null && !retry) return "pending";
  if (!readable) return "unavailable";
  const key = media.id + job.suffix;
  const pathKey = normalizedPathKey(media.filePath);
  if (retry) state.skipped.delete(key);
  if (state.skipped.get(key) === pathKey) return "unavailable";
  if (state.pending.has(key)) return "pending";
  const audio = job.suffix === AUDIO_SUFFIX;
  const sameLine = [...state.pending].filter(k => k.endsWith(AUDIO_SUFFIX) === audio).length;
  if (sameLine >= MAX_PENDING_TRANSCODES) return "busy";

  state.pending.add(key);
  const run = (line: Promise<void>) => line
    .then(async () => {
      const build = await job.plan(ffmpeg, videoPath);
      if (!build) {
        state.skipped.set(key, pathKey);
        return;
      }
      // 화질 사본은 작업 센터의 한 줄 대기열(scheduleWork)로, 소리 파일은 그 줄을 기다리지 않고 바로 (observeWork)
      await (audio ? observeWork : scheduleWork)(`transcode:${key}`, job.label, () => build(outPath));
      // 만드는 동안 영상이 지워졌으면 사본도 남기지 않는다
      if (!fs.existsSync(videoPath)) {
        fs.rmSync(outPath, { force: true });
        lowQualityCache.delete(lowQualityCacheKey(outPath));
      } else {
        const exists = fs.existsSync(outPath);
        if (!exists) state.skipped.set(key, pathKey);
        setLowQualityCache(lowQualityCacheKey(outPath), exists);
      }
    })
    .catch(error => {
      state.skipped.set(key, pathKey);
      console.error("[transcode] failed:", key, error instanceof Error ? error.message : error);
    })
    .finally(() => { state.pending.delete(key); });
  if (audio) state.audioChain = run(state.audioChain ?? Promise.resolve());
  else state.chain = run(state.chain);
  return "pending";
}

interface VideoInfo {
  codec: string;
  width: number;
  height: number;
  /** 전체 평균 비트레이트 (kb/s). 알 수 없으면 null */
  bitrateKbps?: number | null;
  /** 픽셀 포맷 (yuv420p, yuv420p10le 등). 알 수 없으면 null */
  pixFmt?: string | null;
}

interface MediaInfo {
  format: string;
  video: VideoInfo | null;
  /** 첫 소리 코덱 (aac·opus 등), 소리가 없으면 null */
  audio: string | null;
  /** 원본 파일 크기(바이트). 읽지 못하면 null */
  sizeBytes: number | null;
}

/** ffmpeg -i 출력에서 컨테이너·영상 코덱·해상도·픽셀 포맷·비트레이트·소리 코덱을 읽는다 (lib/media-probe.ts와 같은 방식) */
async function probeMedia(ffmpeg: string, videoPath: string): Promise<MediaInfo> {
  const sizeBytes = await probeFileSystem(fs.promises.stat(videoPath).then(s => s.size, () => null));
  return new Promise(resolve => {
    const child = spawn(ffmpeg, ["-nostdin", "-hide_banner", "-i", videoPath], { windowsHide: true });
    let stderr = "";
    let settled = false;
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const format = stderr.match(/Input #0, ([^ ]+?),? from/)?.[1] ?? "";
      const videoLine = stderr.match(/Stream #[^\n]*Video:[^\n]*/)?.[0] ?? "";
      const video = videoLine.match(/Video: (\w+)[^\n]*?\b(\d{2,5})x(\d{2,5})\b/);
      const pixFmt = videoLine.match(/,\s*(yuv[a-z0-9]+|gbr[a-z0-9]+|rgb[a-z0-9]+|bgr[a-z0-9]+|gray[a-z0-9]*|nv12|p010[a-z0-9]*)(?:\(|\s|,|$)/i)?.[1]?.toLowerCase() ?? null;
      const durationMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const durationSec = durationMatch
        ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
        : null;
      const reportedBitrate = stderr.match(/Duration:[^\n]*bitrate:\s*(\d+)\s*kb\/s/)?.[1];
      const bitrateKbps = reportedBitrate && Number(reportedBitrate) > 0
        ? Number(reportedBitrate)
        : sizeBytes && durationSec && durationSec > 0
          ? Math.round((sizeBytes * 8) / (durationSec * 1000))
          : null;
      resolve({
        format,
        video: video ? { codec: video[1], width: Number(video[2]), height: Number(video[3]), bitrateKbps, pixFmt } : null,
        audio: stderr.match(/Stream #[^\n]*Audio: (\w+)/)?.[1] ?? null,
        sizeBytes,
      });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish();
    }, 25_000);
    timer.unref();
    child.on("close", finish);
    child.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ format: "", video: null, audio: null, sizeBytes });
    });
  });
}

function isUniversalH264Mp4(info: VideoInfo, format: string, audio: string | null): boolean {
  const standardPixFmt = !info.pixFmt || info.pixFmt === "yuv420p" || info.pixFmt === "yuvj420p";
  return info.codec === "h264" && format.includes("mp4") && standardPixFmt && (!audio || audio === "aac" || audio === "mp3");
}

/**
 * 만들 필요가 없는 영상.
 * - 720p: 이미 호환되는 H.264 MP4이면서 720p 이하이거나, 1080p 이하이면서 평균 비트레이트가 720p 목표(3 Mbps) 이하면
 *   다시 압축해도 화질만 낮아지고 용량은 같거나 커지므로 원본을 그대로 쓴다.
 * - 480p: 원본이 480p 이하면 720p 사본(또는 원본)이 이미 그 크기라 더 줄일 게 없다.
 */
export function isAlreadyLight(
  info: VideoInfo,
  format: string,
  height: LowQualityHeight,
  audio: string | null = null,
): boolean {
  const shortSide = Math.min(info.width, info.height);
  if (height === 720) {
    if (!isUniversalH264Mp4(info, format, audio)) return false;
    if (shortSide <= 720) return true;
    return shortSide <= 1080 && typeof info.bitrateKbps === "number" && info.bitrateKbps > 0 && info.bitrateKbps <= LIGHT_720P_MAX_KBPS;
  }
  return shortSide <= height;
}

/** 호환되는 H.264 MP4 원본을 변환했는데 용량이 거의 줄지 않거나 더 커졌다면 사본을 버린다 */
export function shouldDiscardLargerCopy(params: {
  height: LowQualityHeight;
  universalSource: boolean;
  sourceBytes: number | null;
  outputBytes: number;
}): boolean {
  const { height, universalSource, sourceBytes, outputBytes } = params;
  if (!universalSource || !sourceBytes || sourceBytes < SIZE_GUARD_MIN_SOURCE_BYTES) return false;
  const ratio = height === 720 ? 0.95 : 1.0;
  return outputBytes >= Math.floor(sourceBytes * ratio);
}

function cpuEncodeThreads(): string[] {
  const configured = Number.parseInt(process.env.FFMPEG_THREADS?.trim() ?? "", 10);
  if (Number.isInteger(configured) && configured >= 1 && configured <= 16) {
    return ["-threads", String(configured)];
  }
  // 2~3GB 이하 저메모리 리눅스 NAS(DS225+ 등)에서 CPU 변환이 웹 서버를 멈추지 않도록 기본 2스레드로 제한
  if (process.platform === "linux" && os.totalmem() <= 3 * 1024 ** 3) {
    return ["-threads", "2"];
  }
  return [];
}

/** 그래픽카드로 풀고 만들기 → 그래픽카드로 만들기만 → CPU 순서로 시도한다 (4K AV1 기준 1.8배속 / 0.5배속 / 0.5배속) */
export function encodeMethods(info: VideoInfo, height: LowQualityHeight) {
  const tier = TIERS[height];
  // 이미 H.264 원본이면 원본 비트레이트보다 높게 부풀리지 않도록 maxrate 상한을 원본 아래로 맞춘다
  const cappedMaxrateKbps = info.codec === "h264" && typeof info.bitrateKbps === "number" && info.bitrateKbps > 0
    ? Math.min(tier.maxrateKbps, Math.max(400, Math.round(info.bitrateKbps * 0.85)))
    : tier.maxrateKbps;
  const maxrate = `${cappedMaxrateKbps}k`;
  const bufsize = `${cappedMaxrateKbps * 2}k`;
  const limit = ["-maxrate", maxrate, "-bufsize", bufsize];
  // 세로 영상은 가로를 높이 값에 맞춘다. 이미 작으면 크기는 그대로 두고 형식만 바꾼다
  const needsScale = Math.min(info.width, info.height) > height;
  const size = info.width >= info.height ? `-2:${height}` : `${height}:-2`;
  const cpuFilter = `${needsScale ? `scale=${size},` : ""}format=yuv420p`;
  const cpuThreads = cpuEncodeThreads();
  // 고정 목표 비트레이트(-b:v 3M)는 저비트레이트 원본의 용량을 부풀리므로 가변 품질(-rc vbr -cq)을 사용한다
  const nvenc = ["-c:v", "h264_nvenc", "-preset", "p4", "-profile:v", "high", "-rc", "vbr", "-cq", tier.crf, "-b:v", "0", ...limit];
  return [
    { input: ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"], filter: `scale_cuda=${needsScale ? `${size}:` : ""}format=yuv420p`, encoder: nvenc, audio: tier.audio },
    { input: [], filter: cpuFilter, encoder: nvenc, audio: tier.audio },
    { input: cpuThreads, filter: cpuFilter, encoder: ["-c:v", "libx264", "-preset", "veryfast", "-crf", tier.crf, ...cpuThreads, ...limit], audio: tier.audio },
  ];
}

async function buildLowQuality(
  ffmpeg: string,
  videoPath: string,
  outPath: string,
  info: VideoInfo,
  height: LowQualityHeight,
  guard: { universalSource: boolean; sourceBytes: number | null },
): Promise<void> {
  const shouldPublish = (tempPath: string) => {
    try {
      const outputBytes = fs.statSync(tempPath).size;
      if (shouldDiscardLargerCopy({ height, universalSource: guard.universalSource, sourceBytes: guard.sourceBytes, outputBytes })) {
        console.log(`[transcode] ${height}p 사본(${outputBytes}B)이 원본(${guard.sourceBytes}B)보다 가볍지 않아 폐기합니다: ${path.basename(videoPath)}`);
        return false;
      }
    } catch {}
    return true;
  };
  // 그래픽카드가 없거나 그 코덱을 풀지 못하면 ffmpeg가 곧바로 실패하므로 다음 방식으로 넘어간다
  let lastError: unknown;
  for (const method of encodeMethods(info, height)) {
    try {
      await runFfmpeg(ffmpeg, outPath, [
        ...method.input, "-i", videoPath,
        "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-vf", method.filter, ...method.encoder,
        "-c:a", "aac", "-b:a", method.audio, "-ac", "2",
      ], shouldPublish);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** 입력·변환 인자(inputAndCodec)로 임시 파일에 만든 뒤, 다 되면 사본 이름으로 바꾼다 */
function runFfmpeg(ffmpeg: string, outPath: string, inputAndCodec: string[], shouldPublish?: (tempPath: string) => boolean): Promise<void> {
  const tempPath = partPath(outPath);
  const args = [
    "-y", "-hide_banner", "-loglevel", "error", ...inputAndCodec,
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
      try {
        if (code === 0 && fs.existsSync(tempPath)) {
          if (shouldPublish && !shouldPublish(tempPath)) {
            try { fs.rmSync(tempPath, { force: true }); } catch {}
            resolve();
            return;
          }
          publishPart(tempPath, outPath);
          resolve();
        } else {
          try { fs.rmSync(tempPath, { force: true }); } catch {}
          reject(new Error(`ffmpeg exit ${code}: ${stderr}`));
        }
      } catch (error) {
        try { fs.rmSync(tempPath, { force: true }); } catch {}
        reject(error);
      }
    });
  });
}
