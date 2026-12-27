import { spawn, execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import os from "os";
import { randomUUID } from "node:crypto";
import path from "path";
import ffmpegStatic from "ffmpeg-static";
import { invalidateSubtitleDirCache, PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { assertDownloadStorage, downloadDirectory, DownloadStorageFullError, isFolderReachable, isNetworkPath, isStorageFullError, StorageUnavailableError } from "@/lib/media-storage";
import { isMissavUrl, normalizeExternalThumbnailUrl, resolveExternalMediaUrl, validateExternalMediaUrl } from "@/lib/url-safety";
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

export type DownloadStage = "downloading" | "merging" | "transferring" | "finalizing";

const LOCAL_STAGE_SAFETY_BYTES = 512 * 1024 ** 2;
const LOCAL_STAGE_UNKNOWN_MIN_BYTES = 8 * 1024 ** 3;
const COPY_CHUNK_BYTES = 4 * 1024 * 1024;

export interface DownloadOptions {
  directory?: string;
  onProgress?: (progress: number, totalBytes?: number, estimated?: boolean) => void;
  onStage?: (stage: DownloadStage) => void;
  /** 취소 신호 — 대기열에서 다운로드를 취소하면 yt-dlp 프로세스를 종료한다 */
  signal?: AbortSignal;
  /** 한국어·영어 자막(자동 생성 포함)을 영상과 같은 이름의 .vtt로 함께 저장 */
  subtitles?: boolean;
}

export function detectYtDlpStage(line: string): DownloadStage | null {
  return /^\[(Merger|Fixup\w+|ExtractAudio|VideoRemuxer|ffmpeg)\]/i.test(line.trim()) ? "merging" : null;
}

export async function pickDownloadWorkRoot(
  mediaDir: string,
  requiredLocalBytes: number,
  localRoot = path.join(os.tmpdir(), "media-archive-downloads"),
): Promise<{ workRoot: string; stagedLocally: boolean }> {
  if (!isNetworkPath(mediaDir)) return { workRoot: mediaDir, stagedLocally: false };
  try {
    await fs.promises.mkdir(/* turbopackIgnore: true */ localRoot, { recursive: true });
    const stats = await fs.promises.statfs(/* turbopackIgnore: true */ localRoot);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (Number.isFinite(freeBytes) && freeBytes >= requiredLocalBytes) {
      return { workRoot: localRoot, stagedLocally: true };
    }
  } catch {}
  return { workRoot: mediaDir, stagedLocally: false };
}

export async function copyFileWithProgress(
  source: string,
  destination: string,
  options?: { signal?: AbortSignal; onProgress?: (percent: number, totalBytes: number) => void },
): Promise<void> {
  const { signal, onProgress } = options ?? {};
  if (signal?.aborted) throw new DownloadCanceledError();
  const { size: totalBytes } = await fs.promises.stat(/* turbopackIgnore: true */ source);
  onProgress?.(totalBytes === 0 ? 100 : 0, totalBytes);

  await new Promise<void>((resolve, reject) => {
    const read = fs.createReadStream(/* turbopackIgnore: true */ source, { highWaterMark: COPY_CHUNK_BYTES });
    const write = fs.createWriteStream(/* turbopackIgnore: true */ destination, { flags: "wx", highWaterMark: COPY_CHUNK_BYTES });
    let copied = 0;
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const onceClosed = (stream: NodeJS.EventEmitter & { closed?: boolean }) =>
      stream.closed
        ? Promise.resolve()
        : new Promise<void>(done => {
            stream.once("close", done);
            stream.once("error", () => {});
          });
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      const closing = Promise.all([onceClosed(read), onceClosed(write)]);
      read.destroy();
      write.destroy();
      // Windows/SMB에서 파일 핸들이 완전히 닫힌 뒤 호출자가 임시 파일을 지울 수 있게 기다린다
      void closing.finally(() => reject(err));
    };
    const onAbort = () => fail(new DownloadCanceledError());

    signal?.addEventListener("abort", onAbort, { once: true });
    read.on("data", (chunk: string | Buffer) => {
      copied += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
      if (totalBytes > 0) {
        onProgress?.(Math.min(100, (copied / totalBytes) * 100), totalBytes);
      }
    });
    read.on("error", fail);
    write.on("error", fail);
    write.on("finish", () => {
      if (settled) return;
      settled = true;
      cleanup();
      onProgress?.(100, totalBytes);
      resolve();
    });
    read.pipe(write);
  });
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

export function findYtDlp(): string {
  // Prefer bundled yt-dlp.exe next to server.js (standalone package)
  const bundled = path.join(/* turbopackIgnore: true */ process.cwd(), "yt-dlp.exe");
  if (fs.existsSync(/* turbopackIgnore: true */ bundled)) {
    console.log("[downloader] yt-dlp bundled:", bundled);
    return bundled;
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const wingetRoot = path.join(/* turbopackIgnore: true */ process.env.LOCALAPPDATA, "Microsoft", "WinGet");
    const linkExe = path.join(/* turbopackIgnore: true */ wingetRoot, "Links", "yt-dlp.exe");
    if (fs.existsSync(/* turbopackIgnore: true */ linkExe)) return linkExe;
    try {
      const packagesDir = path.join(/* turbopackIgnore: true */ wingetRoot, "Packages");
      for (const entry of fs.readdirSync(/* turbopackIgnore: true */ packagesDir)) {
        if (!entry.startsWith("yt-dlp")) continue;
        const pkgExe = path.join(/* turbopackIgnore: true */ packagesDir, entry, "yt-dlp.exe");
        if (fs.existsSync(/* turbopackIgnore: true */ pkgExe)) return pkgExe;
      }
    } catch {}
  }
  return "yt-dlp";
}

export function ytDlpJsRuntimeArgs(execPath = process.execPath): string[] {
  const base = path.basename(execPath).toLowerCase();
  const target = base === "node" || base === "node.exe" ? `node:${execPath}` : "node";
  return ["--js-runtimes", target];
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
    [...ytDlpJsRuntimeArgs(), ...extraArgs, "--dump-json", "--no-playlist", "--flat-playlist", "-I", "1:2", "--", url],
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
  const isWin = process.platform === "win32";
  const envFfmpeg = process.env.FFMPEG_PATH?.trim();
  if (envFfmpeg && fs.existsSync(/* turbopackIgnore: true */ envFfmpeg)) {
    return envFfmpeg;
  }

  // Try ffmpeg-static package import first
  if (ffmpegStatic && fs.existsSync(/* turbopackIgnore: true */ ffmpegStatic)) {
    const bin = isWin ? (ffmpegStatic as string).replace(/\//g, "\\") : (ffmpegStatic as string);
    console.log("[downloader] ffmpeg via import:", bin);
    return bin;
  }

  // Next.js bundler sometimes nullifies the import — resolve path directly
  const direct = path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules", "ffmpeg-static", isWin ? "ffmpeg.exe" : "ffmpeg");
  if (fs.existsSync(/* turbopackIgnore: true */ direct)) {
    console.log("[downloader] ffmpeg via direct path:", direct);
    return direct;
  }

  if (!isWin) {
    for (const systemBin of ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
      if (fs.existsSync(/* turbopackIgnore: true */ systemBin)) {
        console.log("[downloader] ffmpeg via system path:", systemBin);
        return systemBin;
      }
    }
  }

  console.warn("[downloader] ffmpeg not found");
  return null;
}

// The binary is resolved at runtime. Keep Turbopack from tracing the entire
// working directory when the ffmpeg-static path is passed to spawn.
function spawnFfmpeg(binary: string, args: string[], signal?: AbortSignal) {
  return spawn(binary, args, { windowsHide: true, signal });
}

/** Merge videoPath + audioPath → single .mkv via spawn (handles Unicode paths on Windows). */
async function mergeStreams(
  ffmpegBin: string,
  videoPath: string,
  audioPath: string,
  outBase: string,
  signal?: AbortSignal,
): Promise<string> {
  const out = `${outBase}.mkv`;
  const args = ["-y", "-i", videoPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", out];
  console.log(`[downloader] ffmpeg merge: ${path.basename(videoPath)} + ${path.basename(audioPath)} → ${path.basename(out)}`);

  return new Promise((resolve, reject) => {
    const proc = spawnFfmpeg(ffmpegBin, args, signal);
    let stderr = "";
    proc.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("error", (err) => {
      console.error("[downloader] ffmpeg spawn error:", err.message);
      if (!signal?.aborted) reject(err);
    });
    proc.on("close", (code) => {
      if (signal?.aborted) { reject(new DownloadCanceledError()); return; }
      if (code === 0) {
        console.log("[downloader] ffmpeg merge OK →", path.basename(out));
        resolve(out);
      } else {
        const msg = `ffmpeg exit ${code}: ${stderr.slice(-400)}`;
        console.error("[downloader]", msg);
        reject(isStorageFullError(stderr) ? new DownloadStorageFullError() : new Error(msg));
      }
    });
  });
}

// ── public API ────────────────────────────────────────────────────────────────

export async function getMetadata(url: string): Promise<MediaMetadata> {
  const targetUrl = await resolveExternalMediaUrl(url);
  try {
    if (isMissavUrl(targetUrl)) {
      const data = await resolveMissavUrl(targetUrl);
      return {
        title: data.title,
        thumbnailUrl: data.thumbnail,
        type: "VIDEO",
        durationSec: null,
      };
    }

    const ytDlp = findYtDlp();
    const data = await dumpJson(ytDlp, targetUrl);
    return {
      title: data.title || "Unknown Title",
      thumbnailUrl: typeof data.thumbnail === "string" && data.thumbnail ? normalizeExternalThumbnailUrl(data.thumbnail) : "",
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
  { directory, onProgress, onStage, signal, subtitles = false }: DownloadOptions = {},
): Promise<DownloadResult> {
  if (signal?.aborted) throw new DownloadCanceledError();
  const mediaDir = directory ?? await downloadDirectory();
  try {
    return await downloadInDirectory(url, quality, { onProgress, onStage, signal, subtitles }, mediaDir);
  } catch (error) {
    if (signal?.aborted) throw new DownloadCanceledError();
    if (isStorageFullError(error)) throw new DownloadStorageFullError();
    throw error;
  }
}

async function downloadInDirectory(url: string, quality: string, { onProgress, onStage, signal, subtitles }: DownloadOptions, mediaDir: string) {
  // NAS 공유 폴더는 만들지 않는다: 끊긴 경로에서 동기 호출은 서버 전체를 멈추므로 짧게 확인하고, 대기열이 다시 시도하게 알린다
  if (isNetworkPath(mediaDir)) {
    if (!await isFolderReachable(mediaDir)) throw new StorageUnavailableError(mediaDir);
  } else {
    try {
      await fs.promises.mkdir(/* turbopackIgnore: true */ mediaDir, { recursive: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT" || code === "EIO" || code === "ENXIO" || code === "ETIMEDOUT") {
        throw new StorageUnavailableError(mediaDir);
      }
      throw error;
    }
  }

  const suffix = randomUUID().slice(0, 12);
  let workDir: string | null = null;
  const published: string[] = [];
  const createWorkDir = (workRoot: string) => {
    workDir = fs.mkdtempSync(path.join(/* turbopackIgnore: true */ workRoot, ".download-"));
    return workDir;
  };
  const publish = async (currentWorkDir: string, name: string, destination: string, reportTransfer = false) => {
    const source = path.join(currentWorkDir, name);
    const target = path.join(destination, name);
    // 같은 디스크에서는 하드링크 → rename(무복사 이동) 순으로 시도해 이벤트 루프와 2배 공간 소모를 막는다.
    try {
      await fs.promises.link(source, target);
    } catch (error) {
      if (!["EXDEV", "ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      let moved = false;
      if (path.resolve(destination).toLowerCase() === path.resolve(currentWorkDir).toLowerCase() ||
          path.dirname(path.resolve(currentWorkDir)).toLowerCase() === path.resolve(destination).toLowerCase()) {
        try {
          await fs.promises.access(target);
          const existsErr = new Error("Target already exists") as NodeJS.ErrnoException;
          existsErr.code = "EEXIST";
          throw existsErr;
        } catch (accessErr) {
          if ((accessErr as NodeJS.ErrnoException)?.code !== "ENOENT") throw accessErr;
        }
        try {
          await fs.promises.rename(source, target);
          moved = true;
        } catch (renameErr) {
          if ((renameErr as NodeJS.ErrnoException)?.code !== "EXDEV") throw renameErr;
        }
      }
      if (!moved) {
        const tmpTarget = path.join(destination, `.${name}.tmp-${randomUUID().slice(0, 8)}`);
        try {
          if (reportTransfer) {
            onStage?.("transferring");
            await copyFileWithProgress(source, tmpTarget, {
              signal,
              onProgress: (percent, totalBytes) => onProgress?.(percent, totalBytes),
            });
          } else {
            await fs.promises.copyFile(source, tmpTarget, fs.constants.COPYFILE_EXCL);
          }
          await fs.promises.rename(tmpTarget, target);
        } catch (copyErr) {
          await fs.promises.rm(tmpTarget, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
          throw copyErr;
        }
      }
    }
    published.push(target);
    return destination === PUBLIC_MEDIA_DIR ? `/media/${name}` : target;
  };
  try {
    return await downloadIntoWorkspace(url, quality, { onProgress, onStage, signal, subtitles }, mediaDir, suffix, createWorkDir, publish);
  } catch (error) {
    for (const file of published) {
      try { await fs.promises.unlink(file); } catch (cleanupError) { console.warn("[downloader] 파일 정리 실패", cleanupError); }
    }
    if (signal?.aborted) throw new DownloadCanceledError();
    throw error;
  } finally {
    if (workDir) {
      try { await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
      catch (error) { console.warn("[downloader] 임시 폴더 정리 실패", error); }
    }
  }
}

async function downloadIntoWorkspace(
  url: string,
  quality: string,
  { onProgress, onStage, signal, subtitles }: DownloadOptions,
  mediaDir: string,
  suffix: string,
  createWorkDir: (workRoot: string) => string,
  publish: (workDir: string, name: string, destination: string, reportTransfer?: boolean) => Promise<string>,
): Promise<DownloadResult> {
  const throwIfCanceled = () => {
    if (signal?.aborted) throw new DownloadCanceledError();
  };
  const targetUrl = await resolveExternalMediaUrl(url, { signal });
  throwIfCanceled();

  if (isMissavUrl(targetUrl)) {
    const missavData = await resolveMissavUrl(targetUrl);
    throwIfCanceled();
    const ffmpegBin = findFfmpeg();
    if (!ffmpegBin) throw new Error("ffmpeg is required for MissAV downloads");

    const { workRoot } = await pickDownloadWorkRoot(mediaDir, LOCAL_STAGE_UNKNOWN_MIN_BYTES);
    throwIfCanceled();
    const workDir = createWorkDir(workRoot);

    const dateStr = toLocalDateString();
    const safeTitle = (missavData.title || "UnknownVideo").replace(/[\\/:*?"<>|#]/g, "");
    const baseNameTemplate = `${dateStr}_${safeTitle}_missav_${String(missavData.id).replace(/[^\w-]/g, "_")}_${suffix}`;
    const outputTemplate = path.join(workDir, `${baseNameTemplate}.mp4`);

    console.log(`[downloader] MissAV ffmpeg direct download: ${outputTemplate}`);
    onStage?.("downloading");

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
      const child = spawnFfmpeg(ffmpegBin, ffmpegArgs, signal);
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
      child.on("error", error => { if (!signal?.aborted) reject(error); });
      child.on("close", (code) => {
        if (signal?.aborted) { reject(new DownloadCanceledError()); return; }
        try {
          if (code === 0) {
            if (fs.existsSync(outputTemplate)) onProgress?.(100, fs.statSync(outputTemplate).size);
            resolve();
          } else if (isStorageFullError(stderrBuffer)) reject(new DownloadStorageFullError());
          else reject(new Error(`ffmpeg exit code ${code}`));
        } catch (error) {
          reject(error);
        }
      });
    });

    const thumbTemplate = path.join(/* turbopackIgnore: true */ workDir, `${baseNameTemplate}.jpg`);
    try {
      const thumbCheck = validateExternalMediaUrl(missavData.thumbnail);
      if (thumbCheck.ok) {
        const res = await fetch(thumbCheck.url, { signal });
        if (res.ok) fs.writeFileSync(/* turbopackIgnore: true */ thumbTemplate, Buffer.from(await res.arrayBuffer()));
      }
    } catch (e) {
      if (isStorageFullError(e)) throw e;
      console.error("Failed to download MissAV thumbnail", e);
    }

    throwIfCanceled();
    const thumbPath = fs.existsSync(thumbTemplate) ? await publish(workDir, path.basename(thumbTemplate), mediaDir) : missavData.thumbnail;
    const videoPath = await publish(workDir, path.basename(outputTemplate), mediaDir, true);
    onStage?.("finalizing");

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
  const ffmpegBin = findFfmpeg();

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
  const sortArg = ffmpegBin && quality !== "audio" ? ["-S", "res,fps,vcodec:h264,acodec:aac"] : [];

  // ── 5. Fetch metadata with the same format selection ──────────────────────
  // requested_formats에 실제로 받을 파일(영상·음성) 목록과 크기가 담긴다
  const meta = await dumpJson(ytDlp, targetUrl, [...formatArg, ...sortArg], signal);

  let dateStr = toLocalDateString();
  if (meta.upload_date?.length === 8) {
    dateStr = `${meta.upload_date.slice(0, 4)}-${meta.upload_date.slice(4, 6)}-${meta.upload_date.slice(6, 8)}`;
  }
  const safeTitle = (meta.title || "UnknownVideo").replace(/[\\/:*?"<>|#]/g, "");
  const qualityStr = quality === "audio" ? "audio" : "%(height)sp";
  const baseNameTemplate = `${dateStr}_${safeTitle.replace(/%/g, "%%")}_${qualityStr}_${String(meta.id).replace(/[^\w-]/g, "_")}_${suffix}`;

  // 영상·음성을 따로 받으면 파일마다 0→100%가 반복되므로, 받을 파일 전체 기준 진행률로 환산한다
  const requested: { format_id: string; filesize?: number; filesize_approx?: number }[] = meta.requested_formats ?? [];
  const formatIds = requested.map(f => String(f.format_id));
  const sizes = requested.map(f => f.filesize || f.filesize_approx || 0);
  const knownTotal = sizes.every(s => s > 0) ? sizes.reduce((a, b) => a + b, 0) : 0;
  const totalIsEstimate = requested.some(f => !f.filesize);
  const exactBytes = requested.length ? (totalIsEstimate ? 0 : knownTotal) : Number(meta.filesize);
  const needsMerge = requested.length > 1 || quality === "audio";
  const knownOrEstimatedTotal = knownTotal > 0 ? knownTotal : (Number(meta.filesize || meta.filesize_approx) || 0);
  const requiredLocalBytes = knownOrEstimatedTotal > 0
    ? knownOrEstimatedTotal * (needsMerge ? 2 : 1) + LOCAL_STAGE_SAFETY_BYTES
    : LOCAL_STAGE_UNKNOWN_MIN_BYTES;

  const { workRoot, stagedLocally } = await pickDownloadWorkRoot(mediaDir, requiredLocalBytes);
  throwIfCanceled();

  if (Number.isSafeInteger(exactBytes) && exactBytes > 0) {
    // 로컬 스테이징 시 최종 파일만 NAS로 1회 이동하므로 대상 저장소는 1배 공간만 필요하다.
    await assertDownloadStorage(mediaDir, exactBytes * (stagedLocally ? 1 : (needsMerge ? 2 : 1)));
    throwIfCanceled();
  }
  const workDir = createWorkDir(workRoot);
  onStage?.("downloading");

  const toOverallPercent = (formatId: string, percent: number): number => {
    const index = formatIds.indexOf(formatId);
    if (formatIds.length < 2 || index < 0) return percent;
    if (knownTotal > 0) {
      const done = sizes.slice(0, index).reduce((a, b) => a + b, 0);
      return ((done + sizes[index] * percent / 100) / knownTotal) * 100;
    }
    return (index * 100 + percent) / formatIds.length;
  };

  const outputTemplate = path.join(workDir, `${baseNameTemplate}.%(ext)s`);
  const args: string[] = [
    ...ytDlpJsRuntimeArgs(),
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
    ...(subtitles && ffmpegBin && quality !== "audio" ? [
      "--write-subs", "--write-auto-subs",
      "--sub-langs", "ko,en",
      "--convert-subs", "vtt",
      "--ignore-errors",
    ] : []),
    "--write-thumbnail",
    "-o", outputTemplate,
    "--",
    targetUrl,
  ];

  console.log("[yt-dlp]", args.join(" "));

  // 자막·썸네일 오류로 종료했어도 완성된 영상이 있는지 확인한다.
  let ytdlpCode = 0;
  let storageFull = false;
  let stderrTail = "";
  await new Promise<void>((resolve) => {
    const child = spawn(ytDlp, args, { windowsHide: true, signal });
    let stdoutBuffer = "";
    child.stdout.on("data", (data: Buffer) => {
      stdoutBuffer += data.toString();
      const lines = stdoutBuffer.split(/[\r\n]+/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        const nextStage = detectYtDlpStage(line);
        if (nextStage) {
          onStage?.(nextStage);
          continue;
        }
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
      const line = data.toString();
      stderrTail = (stderrTail + line).slice(-4096);
      storageFull ||= isStorageFullError(stderrTail);
      for (const stderrLine of line.split(/[\r\n]+/)) {
        const nextStage = detectYtDlpStage(stderrLine);
        if (nextStage) onStage?.(nextStage);
      }
      console.log("[yt-dlp stderr]", line.trimEnd());
    });
    child.on("error", (err) => {
      storageFull ||= isStorageFullError(err);
      console.error("[yt-dlp error]", err.message);
      ytdlpCode = 1;
    });
    child.on("close", (code) => {
      ytdlpCode = code ?? 1;
      if (code !== 0) console.warn(`[yt-dlp] exit ${code} — checking for output files anyway`);
      resolve();
    });
  });

  throwIfCanceled();
  if (storageFull) throw new DownloadStorageFullError();
  const allRelated = fs.readdirSync(/* turbopackIgnore: true */ workDir);
  const thumbFile = allRelated.find(f => /\.(jpg|jpeg|webp|png)$/i.test(f));
  const mediaFiles = allRelated.filter(f =>
    /\.(mp4|mkv|webm|mov|m4v|avi|mp3|m4a|aac|ogg|opus|wav|flac|mpa)$/i.test(f) &&
    fs.statSync(path.join(workDir, f)).size > 0,
  );
  const lastErrorLine = stderrTail
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => /^ERROR:/i.test(line))
    .pop();
  if (!mediaFiles.length) {
    throw new Error(
      lastErrorLine
        ? `yt-dlp failed (exit ${ytdlpCode}): ${lastErrorLine.slice(0, 300)}`
        : `yt-dlp failed (exit ${ytdlpCode}) and produced no output files`,
    );
  }

  const streamSuffix = (file: string) => {
    const stem = path.parse(file).name;
    return formatIds.map(id => `.f${id}`).find(suffix => stem.endsWith(suffix))
      ?? /\.f\d+$/.exec(stem)?.[0];
  };
  const completeFiles = mediaFiles.filter(file => !streamSuffix(file));
  let videoFile = completeFiles.find(file => file.endsWith(quality === "audio" ? ".mp3" : ".mp4"))
    ?? completeFiles[0];
  const incomplete = "요청한 영상과 음성을 모두 다운로드하지 못했습니다.";
  if (!videoFile && ffmpegBin && formatIds.length === 2) {
    const findStream = (id: string) => mediaFiles.find(file => streamSuffix(file) === `.f${id}`);
    const videoStream = findStream(formatIds[0]);
    const audioStream = findStream(formatIds[1]);
    if (videoStream && audioStream) {
      onStage?.("merging");
      const outStem = path.parse(videoStream).name.slice(0, -`.f${formatIds[0]}`.length);
      const merged = await mergeStreams(ffmpegBin, path.join(workDir, videoStream), path.join(workDir, audioStream), path.join(workDir, outStem), signal);
      videoFile = path.basename(merged);
    }
  }
  if (!videoFile || (!ffmpegBin && ytdlpCode !== 0)) throw new Error(incomplete);
  if (quality === "audio" && path.extname(videoFile).toLowerCase() !== ".mp3") {
    throw new Error("다운로드한 음성을 MP3로 변환하지 못했습니다.");
  }
  if (ffmpegBin) {
    const maps = [
      ...(quality !== "audio" && (formatIds.length > 1 || meta.vcodec !== "none") ? ["-map", "0:v:0"] : []),
      ...(quality === "audio" || formatIds.length > 1 || meta.acodec !== "none" ? ["-map", "0:a:0"] : []),
    ];
    try {
      await execFileAsync(ffmpegBin, [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-i", path.join(workDir, videoFile),
        ...maps, "-t", "0", "-c", "copy", "-f", "null", "-",
      ], { windowsHide: true, signal, timeout: 15_000 });
    } catch {
      throwIfCanceled();
      throw new Error(incomplete);
    }
  }
  let thumbnail = thumbFile;
  if (!thumbnail && meta.thumbnail) {
    const template = path.join(/* turbopackIgnore: true */ workDir, `${path.parse(videoFile).name.replace(/%/g, "%%")}.%(ext)s`);
    await new Promise<void>(resolve => {
      const child = spawn(ytDlp, [...ytDlpJsRuntimeArgs(), "--skip-download", "--write-thumbnail", "--no-playlist", "-o", template, "--", targetUrl], { windowsHide: true, signal });
      child.stderr?.on("data", (d: Buffer) => console.log("[yt-dlp thumb]", d.toString().trimEnd()));
      child.on("error", () => {});
      child.on("close", () => resolve());
    });
    thumbnail = fs.readdirSync(workDir).find(f => /\.(jpg|jpeg|webp|png)$/i.test(f));
  }

  throwIfCanceled();
  const videoStem = path.parse(videoFile).name;
  let publishedSub = false;
  for (const file of allRelated) {
    if (file.startsWith(`${videoStem}.`) && /\.vtt$/i.test(file)) {
      await publish(workDir, file, mediaDir);
      publishedSub = true;
    }
  }
  if (publishedSub) invalidateSubtitleDirCache?.(mediaDir);
  let webThumbPath = typeof meta.thumbnail === "string" && meta.thumbnail ? normalizeExternalThumbnailUrl(meta.thumbnail) : "";
  if (thumbnail) {
    try {
      await fs.promises.mkdir(PUBLIC_MEDIA_DIR, { recursive: true });
      webThumbPath = await publish(workDir, thumbnail, PUBLIC_MEDIA_DIR);
    } catch (error) {
      if (mediaDir === PUBLIC_MEDIA_DIR) throw error;
      webThumbPath = await publish(workDir, thumbnail, mediaDir);
    }
  }

  const publishedVideo = await publish(workDir, videoFile, mediaDir, true);
  onStage?.("finalizing");

  return {
    filePath: publishedVideo,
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
  const checked = validateExternalMediaUrl(url);
  if (!checked.ok || isMissavUrl(checked.url)) return [];
  const targetUrl = await resolveExternalMediaUrl(checked.url);
  const data = await dumpJson(findYtDlp(), targetUrl);
  const parsed = parseChapters(data.chapters);
  if (parsed.length > 0) return parsed;
  if (typeof data.description === "string" && data.description.trim()) {
    const durationSec = typeof data.duration === "number" && Number.isFinite(data.duration) ? data.duration : null;
    const fromDescription = parseChapterLines(data.description, durationSec);
    if (fromDescription.length >= 2) return fromDescription;
  }
  return [];
}
