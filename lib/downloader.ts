import { spawn, execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { prisma } from "@/lib/prisma";
import ffmpegStatic from "ffmpeg-static";
import { PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { isMissavUrl, validateExternalMediaUrl } from "@/lib/url-safety";
import { resolveMissavUrl } from "./missav-resolver";
import { toLocalDateString } from "./local-date";
import { parseChapters, type ChapterInput } from "./media-markers";
import { parseChapterLines } from "./chapter-parse";

const execFileAsync = promisify(execFile);
// --dump-json 결과는 수 MB가 될 수 있어 기본 버퍼(1MB)보다 넉넉하게 잡는다
const DUMP_JSON_MAX_BUFFER = 64 * 1024 * 1024;

export interface MediaMetadata {
  title: string;
  thumbnailUrl: string;
  type: string;
  /** 재생 길이(초). 알 수 없으면 null */
  durationSec: number | null;
}

export interface DownloadOptions {
  onProgress?: (progress: number, totalBytes?: number, estimated?: boolean) => void;
  /** 취소 신호 — 대기열에서 다운로드를 취소하면 yt-dlp 프로세스를 종료한다 */
  signal?: AbortSignal;
  /** 한국어·영어 자막(자동 생성 포함)을 영상과 같은 이름의 .vtt로 함께 저장 */
  subtitles?: boolean;
}

export interface DownloadResult {
  filePath: string;
  thumbnailPath: string;
  title: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  /** 원본의 챕터 (YouTube 등). 없으면 빈 목록 */
  chapters?: ChapterInput[];
}

/** 취소로 중단된 다운로드를 구분하기 위한 오류 */
export class DownloadCanceledError extends Error {
  constructor() {
    super("다운로드가 취소되었습니다.");
    this.name = "DownloadCanceledError";
  }
}

// ── binary helpers ───────────────────────────────────────────────────────────

function findYtDlp(): string {
  // Prefer bundled yt-dlp.exe next to server.js (standalone package)
  const bundled = path.join(/* turbopackIgnore: true */ process.cwd(), "yt-dlp.exe");
  if (fs.existsSync(/* turbopackIgnore: true */ bundled)) {
    console.log("[downloader] yt-dlp bundled:", bundled);
    return bundled;
  }
  return "yt-dlp";
}

/**
 * yt-dlp로 영상 정보(JSON)를 읽는다.
 * - 셸을 거치지 않고 인자 배열로 실행해 URL·포맷 문자열의 특수문자(<, >, &, ")가 해석되지 않게 한다.
 * - --no-playlist: `watch?v=…&list=…` 주소에서 재생목록 전체가 아니라 해당 영상만 다룬다.
 * - --flat-playlist -I 1:2: 재생목록 전용 주소면 항목을 모두 분석하지 않고 2줄만 받아 바로 거절한다.
 */
async function dumpJson(ytDlp: string, url: string, extraArgs: string[] = [], signal?: AbortSignal) {
  const { stdout } = await execFileAsync(
    ytDlp,
    [...extraArgs, "--dump-json", "--no-playlist", "--flat-playlist", "-I", "1:2", "--", url],
    { maxBuffer: DUMP_JSON_MAX_BUFFER, windowsHide: true, signal },
  );
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length > 1) {
    throw new Error("재생목록 주소는 저장할 수 없습니다. 영상 하나의 주소를 입력해 주세요.");
  }
  return JSON.parse(lines[0]);
}

// ── ffmpeg helpers ────────────────────────────────────────────────────────────

export function findFfmpeg(): string | null {
  // Try ffmpeg-static package import first
  if (ffmpegStatic && fs.existsSync(/* turbopackIgnore: true */ ffmpegStatic)) {
    const bin = (ffmpegStatic as string).replace(/\//g, "\\");
    console.log("[downloader] ffmpeg via import:", bin);
    return bin;
  }

  // Next.js bundler sometimes nullifies the import — resolve path directly
  const direct = path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg.exe");
  if (fs.existsSync(/* turbopackIgnore: true */ direct)) {
    console.log("[downloader] ffmpeg via direct path:", direct);
    return direct;
  }

  console.warn("[downloader] ffmpeg not found");
  return null;
}

/** Merge videoPath + audioPath → single .mkv via spawn (handles Unicode paths on Windows). */
async function mergeStreams(
  ffmpegBin: string,
  videoPath: string,
  audioPath: string,
  outBase: string,
): Promise<string> {
  const out = `${outBase}.mkv`;
  const args = ["-y", "-i", videoPath, "-i", audioPath, "-map", "0", "-map", "1", "-c", "copy", out];
  console.log(`[downloader] ffmpeg merge: ${path.basename(videoPath)} + ${path.basename(audioPath)} → ${path.basename(out)}`);

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { windowsHide: true });
    let stderr = "";
    proc.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("error", (err) => {
      console.error("[downloader] ffmpeg spawn error:", err.message);
      reject(err);
    });
    proc.on("close", (code) => {
      if (code === 0) {
        console.log("[downloader] ffmpeg merge OK →", path.basename(out));
        resolve(out);
      } else {
        const msg = `ffmpeg exit ${code}: ${stderr.slice(-400)}`;
        console.error("[downloader]", msg);
        reject(new Error(msg));
      }
    });
  });
}

// ── public API ────────────────────────────────────────────────────────────────

export async function getMetadata(url: string): Promise<MediaMetadata> {
  try {
    if (isMissavUrl(url)) {
      const data = await resolveMissavUrl(url);
      return {
        title: data.title,
        thumbnailUrl: data.thumbnail,
        type: "VIDEO",
        durationSec: null,
      };
    }

    const ytDlp = findYtDlp();
    const data = await dumpJson(ytDlp, url);
    return {
      title: data.title || "Unknown Title",
      thumbnailUrl: data.thumbnail || "",
      type: "VIDEO",
      durationSec: typeof data.duration === "number" ? data.duration : null,
    };
  } catch (error: unknown) {
    console.error("Error fetching metadata:", error);
    throw new Error(`Failed to fetch metadata: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function downloadMedia(
  url: string,
  quality: string = "best",
  { onProgress, signal, subtitles = false }: DownloadOptions = {},
): Promise<DownloadResult> {
  if (signal?.aborted) throw new DownloadCanceledError();
  // ── 1. Resolve download directory ─────────────────────────────────────────
  let mediaDir = PUBLIC_MEDIA_DIR;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const setting = await (prisma as any).settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
    if (setting?.value?.trim()) mediaDir = setting.value.trim();
  } catch (err) {
    console.error("Error reading settings:", err);
  }
  if (!fs.existsSync(/* turbopackIgnore: true */ mediaDir)) fs.mkdirSync(/* turbopackIgnore: true */ mediaDir, { recursive: true });

  // ── 2. Fetch metadata ──────────────────────────────────────────────────────
  if (isMissavUrl(url)) {
    const missavData = await resolveMissavUrl(url);
    const ffmpegBin = findFfmpeg();
    if (!ffmpegBin) throw new Error("ffmpeg is required for MissAV downloads");

    const dateStr = toLocalDateString();
    const safeTitle = (missavData.title || "UnknownVideo").replace(/[\\/:*?"<>|#]/g, "");
    const baseNameTemplate = `${dateStr}_${safeTitle}_missav_${missavData.id}`;
    const outputTemplate = path.join(mediaDir, `${baseNameTemplate}.mp4`);

    console.log(`[downloader] MissAV ffmpeg direct download: ${outputTemplate}`);

    // We can use ffmpeg directly
    const ffmpegArgs = [
      "-y",
      "-nostats", "-progress", "pipe:1",
      "-headers", `Referer: https://missav123.com/\r\nUser-Agent: ${missavData.userAgent}\r\n`,
      "-i", missavData.m3u8,
      "-c", "copy",
      outputTemplate
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegBin, ffmpegArgs, { windowsHide: true, signal });
      let duration = 0;
      let estimatedBytes = 0;
      let stderrBuffer = "";
      let stdoutBuffer = "";
      child.stderr.on("data", (d: Buffer) => {
        stderrBuffer = (stderrBuffer + d.toString()).slice(-4096);
        const match = stderrBuffer.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (match) duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        const bitrate = stderrBuffer.match(/Duration:[^\r\n]*bitrate:\s*(\d+)\s*kb\/s/);
        if (bitrate && duration > 0) estimatedBytes = Math.round(duration * Number(bitrate[1]) * 1000 / 8);
      });
      child.stdout.on("data", (d: Buffer) => {
        stdoutBuffer += d.toString();
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() || "";
        for (const line of lines) {
          const match = line.match(/^out_time_us=(\d+)$/) || line.match(/^out_time_ms=(\d+)$/);
          if (match && duration > 0) {
            onProgress?.(Math.min(99.9, Number(match[1]) / 1_000_000 / duration * 100), estimatedBytes || undefined, estimatedBytes > 0);
          }
        }
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) {
          if (fs.existsSync(outputTemplate)) onProgress?.(100, fs.statSync(outputTemplate).size);
          resolve();
        } else reject(new Error(`ffmpeg exit code ${code}`));
      });
    });

    const thumbTemplate = path.join(/* turbopackIgnore: true */ mediaDir, `${baseNameTemplate}.jpg`);
    try {
      const thumbCheck = validateExternalMediaUrl(missavData.thumbnail);
      if (thumbCheck.ok) {
        const res = await fetch(thumbCheck.url);
        const buffer = await res.arrayBuffer();
        fs.writeFileSync(/* turbopackIgnore: true */ thumbTemplate, Buffer.from(buffer));
      }
    } catch (e) {
      console.error("Failed to download MissAV thumbnail", e);
    }

    const isDefault = mediaDir === PUBLIC_MEDIA_DIR;
    const thumbPath = fs.existsSync(thumbTemplate)
      ? (isDefault ? `/media/${path.basename(thumbTemplate)}` : thumbTemplate)
      : missavData.thumbnail;
    const videoPath = isDefault ? `/media/${path.basename(outputTemplate)}` : outputTemplate;

    return {
      filePath: videoPath,
      thumbnailPath: thumbPath,
      title: missavData.title,
      // 길이·해상도는 저장 후 파일에서 확인한다 (lib/media-probe.ts)
      durationSec: null,
      width: null,
      height: null,
    };
  }

  const ytDlp = findYtDlp();

  // ── 3. Check ffmpeg availability (tested once, then cached) ───────────────
  const ffmpegBin = quality === "audio" ? null : findFfmpeg();

  // ── 4. Build format & args ────────────────────────────────────────────────
  let formatArg: string[];

  if (quality === "audio") {
    formatArg = ["-f", "bestaudio/best", "--extract-audio", "--audio-format", "mp3"];
  } else if (ffmpegBin) {
    // ffmpeg available — request separate best streams; yt-dlp/we will merge them (mp4 preferred)
    if (quality === "1080p")
      formatArg = ["-f", "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"];
    else if (quality === "720p")
      formatArg = ["-f", "bestvideo[height<=720]+bestaudio/best[height<=720]/best"];
    else if (quality === "480p")
      formatArg = ["-f", "bestvideo[height<=480]+bestaudio/best[height<=480]/best"];
    else // "best" — no resolution limit
      formatArg = ["-f", "bestvideo+bestaudio/best"];
  } else {
    // No working ffmpeg — use pre-muxed single-file formats (audio already embedded)
    if (quality === "1080p")
      formatArg = ["-f", "bestvideo[height<=1080][acodec!=none][ext=mp4]/best[height<=1080][acodec!=none][ext=mp4]/best[height<=1080][acodec!=none]/best"];
    else if (quality === "720p")
      formatArg = ["-f", "bestvideo[height<=720][acodec!=none][ext=mp4]/best[height<=720][acodec!=none][ext=mp4]/best[height<=720][acodec!=none]/best"];
    else if (quality === "480p")
      formatArg = ["-f", "bestvideo[height<=480][acodec!=none][ext=mp4]/best[height<=480][acodec!=none][ext=mp4]/best[height<=480][acodec!=none]/best"];
    else // "best" — no resolution limit
      formatArg = ["-f", "bestvideo[acodec!=none][ext=mp4]/bestvideo[acodec!=none]/best[acodec!=none][ext=mp4]/best[acodec!=none]/best"];
  }

  // 해상도·프레임이 같다면 H.264 영상 + AAC 음성을 우선 골라, 합친 결과를 mp4로 만들 수 있게 한다.
  // (mkv는 Safari·iOS에서 재생되지 않음. mp4에 담을 수 없는 조합이면 --merge-output-format이 mkv로 대체)
  const sortArg = ffmpegBin ? ["-S", "res,fps,vcodec:h264,acodec:aac"] : [];

  // ── 5. Fetch metadata with the same format selection ──────────────────────
  // requested_formats에 실제로 받을 파일(영상·음성) 목록과 크기가 담긴다
  const meta = await dumpJson(ytDlp, url, [...formatArg, ...sortArg], signal);

  let dateStr = toLocalDateString();
  if (meta.upload_date?.length === 8) {
    dateStr = `${meta.upload_date.slice(0, 4)}-${meta.upload_date.slice(4, 6)}-${meta.upload_date.slice(6, 8)}`;
  }
  const safeTitle = (meta.title || "UnknownVideo").replace(/[\\/:*?"<>|#]/g, "");
  const qualityStr = quality === "audio" ? "audio" : "%(height)sp";
  const baseNameTemplate = `${dateStr}_${safeTitle}_${qualityStr}_${meta.id}`;

  // 영상·음성을 따로 받으면 파일마다 0→100%가 반복되므로, 받을 파일 전체 기준 진행률로 환산한다
  const requested: { format_id: string; filesize?: number; filesize_approx?: number }[] = meta.requested_formats ?? [];
  const formatIds = requested.map(f => String(f.format_id));
  const sizes = requested.map(f => f.filesize || f.filesize_approx || 0);
  const knownTotal = sizes.every(s => s > 0) ? sizes.reduce((a, b) => a + b, 0) : 0;
  const totalIsEstimate = requested.some(f => !f.filesize);
  const toOverallPercent = (formatId: string, percent: number): number => {
    const index = formatIds.indexOf(formatId);
    if (formatIds.length < 2 || index < 0) return percent;
    if (knownTotal > 0) {
      const done = sizes.slice(0, index).reduce((a, b) => a + b, 0);
      return ((done + sizes[index] * percent / 100) / knownTotal) * 100;
    }
    return (index * 100 + percent) / formatIds.length;
  };

  const outputTemplate = path.join(mediaDir, `${baseNameTemplate}.%(ext)s`);
  const args: string[] = [
    ...formatArg,
    ...sortArg,
    "--no-playlist",
    "--newline",
    "--progress-template", "download:PROGRESS %(progress._percent_str)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(info.format_id)s",
    ...(ffmpegBin ? [
      "--merge-output-format", "mp4/mkv",
      "--ffmpeg-location", ffmpegBin,
    ] : []),
    // 자막: 한국어·영어(자동 생성 포함)만 .vtt로 저장. 자막 요청이 실패해도(429 등) 영상은 계속 받는다
    ...(subtitles && ffmpegBin ? [
      "--write-subs", "--write-auto-subs",
      "--sub-langs", "ko,en",
      "--convert-subs", "vtt",
      "--ignore-errors",
    ] : []),
    "--write-thumbnail",
    "-o", outputTemplate,
    "--",
    url,
  ];

  console.log("[yt-dlp]", args.join(" "));

  // ── 6. Run yt-dlp — don't reject on non-0; check for files first ──────────
  let ytdlpCode = 0;
  await new Promise<void>((resolve) => {
    const child = spawn(ytDlp, args, { windowsHide: true, signal });
    let stdoutBuffer = "";
    child.stdout.on("data", (data: Buffer) => {
      stdoutBuffer += data.toString();
      const lines = stdoutBuffer.split(/[\r\n]+/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        const sizeMatch = line.match(/^PROGRESS\s+([\d.]+)%\|([\d.]+|NA)\|([\d.]+|NA)\|(.*)$/);
        if (sizeMatch) {
          const percent = Math.min(100, Math.max(0, Number(sizeMatch[1])));
          if (knownTotal > 0 && formatIds.length > 1) {
            onProgress?.(toOverallPercent(sizeMatch[4].trim(), percent), knownTotal, totalIsEstimate);
            continue;
          }
          const exact = sizeMatch[2] !== "NA" ? Number(sizeMatch[2]) : 0;
          const estimate = sizeMatch[3] !== "NA" ? Math.round(Number(sizeMatch[3])) : 0;
          onProgress?.(toOverallPercent(sizeMatch[4].trim(), percent), exact || estimate || undefined, exact === 0 && estimate > 0);
          continue;
        }
        const match = line.match(/\[download\]\s+([\d.]+)%/);
        if (match) onProgress?.(Math.min(100, Math.max(0, Number(match[1]))));
      }
    });
    child.stderr.on("data", (data: Buffer) => {
      console.log("[yt-dlp stderr]", data.toString().trimEnd());
    });
    child.on("error", (err) => {
      console.error("[yt-dlp error]", err.message);
      resolve(); // still check for partial files
    });
    child.on("close", (code) => {
      ytdlpCode = code ?? 1;
      if (code !== 0) console.warn(`[yt-dlp] exit ${code} — checking for output files anyway`);
      resolve();
    });
  });

  // ── 7. Find output files ──────────────────────────────────────────────────
  const files = fs.readdirSync(/* turbopackIgnore: true */ mediaDir);
  let allRelated = files.filter(f => f.includes(meta.id) && f.includes(dateStr));
  if (allRelated.length === 0) {
    console.warn("[downloader] primary scan (id+date) found nothing — widening to id-only");
    allRelated = files.filter(f => f.includes(meta.id));
  }

  // 취소됐으면 받던 조각 파일을 모두 지우고 중단
  if (signal?.aborted) {
    for (const f of files.filter(f => f.includes(meta.id) && f.includes(dateStr))) {
      try { fs.unlinkSync(path.join(mediaDir, f)); } catch {}
    }
    throw new DownloadCanceledError();
  }

  // Clean up .part files from interrupted downloads
  for (const f of allRelated.filter(f => f.endsWith(".part"))) {
    try { fs.unlinkSync(path.join(mediaDir, f)); } catch {}
  }

  const thumbFile = allRelated.find(f => /\.(jpg|jpeg|webp|png)$/i.test(f));
  // 자막(.vtt 등)·채팅 기록(.json)은 영상 파일 후보에서 제외
  const mediaFiles = allRelated.filter(f => !/\.(jpg|jpeg|webp|png|part|vtt|srt|ass|json)$/i.test(f));

  if (ytdlpCode !== 0 && mediaFiles.length === 0) {
    throw new Error(`yt-dlp failed (exit ${ytdlpCode}) and produced no output files`);
  }

  // Files with a format-ID segment (.f137.mp4, .f251.webm) are still-separate streams
  const mergedFiles = mediaFiles.filter(f => !/\.f\d+\.[^.]+$/.test(f));
  const streamFiles  = mediaFiles.filter(f =>  /\.f\d+\.[^.]+$/.test(f));

  let videoFile: string | undefined;

  if (mergedFiles.length > 0) {
    // 모든 브라우저에서 재생되는 mp4를 우선 선택
    videoFile = mergedFiles.find(f => f.endsWith(".mp4"))
      ?? mergedFiles.find(f => f.endsWith(".mkv"))
      ?? mergedFiles.find(f => f.endsWith(".webm"))
      ?? mergedFiles[0];
    // Clean up any leftover stream files alongside a successfully merged file
    for (const sf of streamFiles) {
      try { fs.unlinkSync(path.join(mediaDir, sf)); } catch {}
    }
    console.log("[downloader] merged file:", videoFile);

  } else if (streamFiles.length >= 2 && ffmpegBin) {
    console.log("[downloader] separate streams, merging manually:", streamFiles);

    const videoStream = streamFiles.find(f => /\.(mp4|webm|mkv)$/i.test(f));
    const audioStream = streamFiles.find(f => /\.(m4a|aac|ogg|opus|webm|mpa|mp3|wav|flac)$/i.test(f) && f !== videoStream);

    if (videoStream && audioStream) {
      const outBase = path.join(mediaDir, videoStream.replace(/\.f\d+\.[^.]+$/, ""));
      try {
        const mergedPath = await mergeStreams(
          ffmpegBin,
          path.join(mediaDir, videoStream),
          path.join(mediaDir, audioStream),
          outBase,
        );
        for (const sf of streamFiles) {
          try { fs.unlinkSync(path.join(mediaDir, sf)); } catch {}
        }
        videoFile = path.basename(mergedPath);
      } catch (err) {
        console.error("[downloader] manual merge failed:", (err as Error).message.slice(0, 200));
        // Keep the video stream; discard the unusable audio stream
        for (const sf of streamFiles.filter(f => f !== videoStream)) {
          try { fs.unlinkSync(path.join(mediaDir, sf)); } catch {}
        }
        videoFile = videoStream;
      }
    } else {
      videoFile = streamFiles[0];
    }

  } else {
    videoFile = mediaFiles[0];
  }

  // ── 8. Thumbnail — copy to public/media/ for web access ─────────────────
  const publicMediaDir = PUBLIC_MEDIA_DIR;
  const isDefault = mediaDir === publicMediaDir;

  // Move a downloaded thumbnail into public/media/ and return the web path.
  // If copy fails (custom dir), falls back to absolute path — stream API handles it.
  const moveThumbnail = (srcDir: string, fileName: string): string => {
    if (isDefault) return `/media/${fileName}`;
    if (!fs.existsSync(publicMediaDir)) fs.mkdirSync(publicMediaDir, { recursive: true });
    try {
      fs.copyFileSync(path.join(srcDir, fileName), path.join(publicMediaDir, fileName));
      fs.unlinkSync(path.join(srcDir, fileName));
      return `/media/${fileName}`;
    } catch (err) {
      console.warn("[downloader] thumbnail copy failed, serving from archive:", (err as Error).message);
      return path.join(srcDir, fileName);
    }
  };

  let webThumbPath: string = meta.thumbnail ?? "";
  if (thumbFile) {
    webThumbPath = moveThumbnail(mediaDir, thumbFile);
    console.log("[downloader] thumbnail →", webThumbPath);
  } else if (meta.thumbnail) {
    // yt-dlp wrote no thumbnail file — retry with --skip-download --write-thumbnail
    console.warn("[downloader] yt-dlp wrote no thumbnail; attempting explicit thumb download");
    const thumbDir = isDefault ? publicMediaDir : mediaDir;
    if (!fs.existsSync(/* turbopackIgnore: true */ thumbDir)) fs.mkdirSync(/* turbopackIgnore: true */ thumbDir, { recursive: true });
    const thumbTemplate = path.join(/* turbopackIgnore: true */ thumbDir, `${dateStr}_${safeTitle}_${meta.id}.%(ext)s`);
    await new Promise<void>((res) => {
      const child = spawn(ytDlp, ["--skip-download", "--write-thumbnail", "--no-playlist", "-o", thumbTemplate, "--", url]);
      child.stderr?.on("data", (d: Buffer) => console.log("[yt-dlp thumb]", d.toString().trimEnd()));
      child.on("close", () => res());
      child.on("error", () => res());
    });
    const fallbackThumb = fs.readdirSync(/* turbopackIgnore: true */ thumbDir).find(
      f => f.includes(meta.id) && /\.(jpg|jpeg|webp|png)$/i.test(f)
    );
    if (fallbackThumb) {
      webThumbPath = moveThumbnail(thumbDir, fallbackThumb);
      console.log("[downloader] fallback thumbnail →", webThumbPath);
    } else {
      console.warn("[downloader] fallback also failed; using CDN URL:", meta.thumbnail);
    }
  }

  return {
    filePath: videoFile
      ? (isDefault ? `/media/${videoFile}` : path.join(mediaDir, videoFile))
      : "",
    thumbnailPath: webThumbPath,
    title: meta.title ?? "Unknown",
    durationSec: typeof meta.duration === "number" ? meta.duration : null,
    width: quality === "audio" ? null : (meta.width ?? null),
    height: quality === "audio" ? null : (meta.height ?? null),
    chapters: parseChapters(meta.chapters),
  };
}

/** 이미 받은 영상의 챕터만 원본 주소에서 다시 읽는다 (영상은 받지 않음) */
export async function fetchChapters(url: string): Promise<ChapterInput[]> {
  if (isMissavUrl(url)) return [];
  const data = await dumpJson(findYtDlp(), url);
  const parsed = parseChapters(data.chapters);
  if (parsed.length > 0) return parsed;
  if (typeof data.description === "string" && data.description.trim()) {
    const durationSec = typeof data.duration === "number" && Number.isFinite(data.duration) ? data.duration : null;
    const fromDescription = parseChapterLines(data.description, durationSec);
    if (fromDescription.length >= 2) return fromDescription;
  }
  return [];
}
