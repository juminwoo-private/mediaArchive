import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { findFfmpeg } from "@/lib/downloader";
import { resolveMediaPath } from "@/lib/media-files";
import { probeMediaInfo } from "@/lib/media-probe";
import { whisperPaths } from "@/lib/auto-subtitles";
import { scheduleWork } from "@/lib/background-work";
import { parseLyrics } from "@/lib/lyrics";
import { alignLyrics, lyricsSource, preciseLyricsAlignment, preciseRetryAnchors, retryPreciseLyricsAlignment, estimateMissingLyrics, lyricsRetryRanges, retryLyricsAlignment, savedLyricsAlignment, type LyricsRetryRange, type RecognizedWord, type LyricsAlignment } from "@/lib/lyrics-alignment";

interface SyncMedia { id: string; filePath: string; durationSec: number | null; }
interface SyncJob {
  id: string; status: "queued" | "running" | "done" | "failed" | "cancelled";
  sourceLyrics: string; progress: number; notice: string; result?: LyricsAlignment; controller: AbortController;
  retryBase?: string;
  precision?: boolean;
  fillEstimates?: boolean;
}
const host = globalThis as unknown as { __lyricsSync?: Map<string, SyncJob> };
const jobs = host.__lyricsSync ??= new Map<string, SyncJob>();
const WINDOW = 120;
export const lyricsSyncAvailable = () => Boolean(whisperPaths() && findFfmpeg());
function precisionPaths() {
  const root = process.env.LYRICS_ALIGN_DIR?.trim() || (process.env.WHISPER_DIR ? path.join(process.env.WHISPER_DIR, "..", "lyrics-align") : "");
  if (!root) return null;
  const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const modelDir = path.join(root, "models"), script = path.join(process.cwd(), "scripts", "align-lyrics.py");
  return [python, path.join(modelDir, "model.pt"), path.join(root, "ready.json"), script].every(file => fs.existsSync(file)) ? { python, modelDir, script, vocals: fs.existsSync(path.join(modelDir, "955717e8-8726e21a.th")) } : null;
}
const keyFor = (mediaId: string, userId: string) => `${mediaId}:${userId}`;
function makeJobRoom(key: string) {
  if (jobs.size >= 40) for (const [id, job] of jobs) if (!["queued", "running"].includes(job.status)) { jobs.delete(id); if (jobs.size < 40) break; }
  if (jobs.size >= 40 && !jobs.has(key)) throw new Error("분석 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.");
}
function restoreLegacyResult(job: SyncJob | undefined, savedLyrics?: string | null) {
  if (!job?.result?.unmatchedLines.length || job.result.lyrics.includes("\nNOTE MEDIA_ARCHIVE_LYRICS_SOURCE\n") || parseLyrics(job.sourceLyrics).format !== "plain") return;
  const before = job.result;
  const restored = savedLyricsAlignment(`${before.lyrics.trim()}\n\nNOTE MEDIA_ARCHIVE_LYRICS_SOURCE\n${JSON.stringify(job.sourceLyrics)}\n`);
  if (!restored || restored.matchedLines !== before.matchedLines || restored.totalLines !== before.totalLines) return;
  job.result = restored;
  // 초기 버전에서 이미 저장한 부분 VTT도 현재 가사로 이어서 재시도할 수 있게 한다.
  if (savedLyrics && parseLyrics(savedLyrics).text === before.lyrics.trim()) job.sourceLyrics = parseLyrics(savedLyrics).text;
}
export function lyricsSyncInfo(mediaId: string, userId: string, savedLyrics?: string | null) {
  const job = jobs.get(keyFor(mediaId, userId));
  restoreLegacyResult(job, savedLyrics);
  const saved = !job && savedLyrics ? savedLyricsAlignment(savedLyrics) : null;
  return { available: lyricsSyncAvailable(), precisionAvailable: Boolean(precisionPaths() && findFfmpeg()), vocalAvailable: Boolean(precisionPaths()?.vocals), precision: job?.precision ?? false, id: job?.id ?? (saved ? "saved" : ""), status: job?.status ?? (saved ? "done" : "none"), progress: job?.progress ?? (saved ? 1 : 0),
    sourceLyrics: job?.sourceLyrics ?? (saved ? parseLyrics(savedLyrics!).text : ""), notice: job?.notice ?? (saved?.unmatchedLines.length ? "저장된 가사의 미감지 부분만 다시 분석할 수 있습니다." : ""), result: job?.result ?? saved };
}
export function cancelLyricsSync(mediaId: string, userId: string) {
  const job = jobs.get(keyFor(mediaId, userId));
  if (!job || !["queued", "running"].includes(job.status)) return false;
  job.controller.abort(); job.status = "cancelled"; job.notice = "분석을 취소했습니다. 기존 가사는 유지합니다.";
  return true;
}
export function requestLyricsSync(media: SyncMedia, userId: string, raw: string, retryOnly = false, precision = false, fillEstimates = false) {
  const sourceLyrics = parseLyrics(raw).text;
  if (!sourceLyrics) throw new Error("먼저 같은 곡의 원문 가사를 등록해 주세요.");
  const whisper = whisperPaths(), ffmpeg = findFfmpeg(), precise = precision ? precisionPaths() : null;
  if (precision && !precise) throw new Error("정밀 정렬기를 먼저 설치해 주세요. npm run setup:lyrics-align 또는 LYRICS_ALIGN_DIR 설정을 확인해 주세요.");
  if ((!precision && !whisper) || !ffmpeg) throw new Error("로컬 음성 분석기를 찾지 못했습니다. WHISPER_DIR와 FFmpeg 설정을 확인해 주세요.");
  const videoPath = resolveMediaPath(media.filePath);
  if (!fs.existsSync(videoPath)) throw new Error("영상 파일을 찾을 수 없습니다.");
  const key = keyFor(media.id, userId), previous = jobs.get(key);
  restoreLegacyResult(previous, sourceLyrics);
  if (previous && ["queued", "running"].includes(previous.status)) {
    if (Boolean(previous.precision) !== precision) throw new Error("진행 중인 분석을 취소한 뒤 다른 분석 방식으로 시작해 주세요.");
    if (previous.sourceLyrics !== sourceLyrics) throw new Error("기존 분석을 취소한 뒤 변경된 가사로 다시 시작해 주세요.");
    return lyricsSyncInfo(media.id, userId);
  }
  const base = retryOnly || precision ? (previous?.result && (previous.sourceLyrics === sourceLyrics || previous.result.lyrics.trim() === sourceLyrics)
    ? previous.result : savedLyricsAlignment(sourceLyrics)) : null;
  if (retryOnly && (!base || !(base.unmatchedLines.length || base.estimatedLines?.length))) throw new Error("다시 분석할 미감지 가사가 없습니다. 부분 결과를 미리보기로 적용한 뒤 시도해 주세요.");
  makeJobRoom(key);
  const job: SyncJob = { id: randomUUID(), sourceLyrics, precision, fillEstimates, status: "queued", progress: 0, notice: precision ? "원문 기준 정밀 정렬을 기다리고 있습니다. 기존 싱크도 다시 보정합니다." : retryOnly ? "미감지 가사의 재분석을 기다리고 있습니다. 기존 시간은 유지합니다." : "로컬 음성 분석을 기다리고 있습니다.", controller: new AbortController(),
    ...(base ? { result: base, ...(retryOnly ? { retryBase: base.lyrics } : {}) } : {}) };
  jobs.set(key, job);
  void (precise ? runPrecision(media, videoPath, job, precise, ffmpeg) : runJob(media, videoPath, job, whisper!, ffmpeg)).catch(error => {
    if (job.controller.signal.aborted) return;
    job.status = "failed"; job.notice = error instanceof Error ? error.message : "자동 싱크를 만들지 못했습니다.";
  });
  return lyricsSyncInfo(media.id, userId);
}

export function estimateLyricsSync(media: SyncMedia, userId: string, raw: string) {
  const key = keyFor(media.id, userId), previous = jobs.get(key);
  if (previous && ["queued", "running"].includes(previous.status)) throw new Error("진행 중인 분석을 마친 뒤 추정 시간을 배정해 주세요.");
  const source = parseLyrics(raw).text;
  const base = previous?.result && (previous.sourceLyrics === source || previous.result.lyrics.trim() === source) ? previous.result : savedLyricsAlignment(source);
  if (!base) throw new Error("먼저 자동 싱크 분석 결과를 만들어 주세요.");
  const result = estimateMissingLyrics(base.lyrics, media.durationSec ?? NaN);
  makeJobRoom(key);
  jobs.set(key, { id: randomUUID(), sourceLyrics: source, precision: previous?.precision, result, status: "done", progress: 1,
    notice: `음성으로 찾은 ${result.matchedLines}줄의 시간은 유지하고 ${result.estimatedLines?.length ?? 0}줄에 추정 시간을 배정했습니다. 미리보기로 확인한 뒤 저장하세요.`, controller: new AbortController() });
  return lyricsSyncInfo(media.id, userId);
}

function addEstimates(job: SyncJob, duration: number) {
  if (job.fillEstimates && job.result?.unmatchedLines.length) job.result = estimateMissingLyrics(job.result.lyrics, duration);
  if (job.result?.estimatedLines?.length) job.notice += ` ${job.result.estimatedLines.length}줄은 앞뒤 가사 사이에 추정 시간을 자동 배정했습니다.`;
  if (job.fillEstimates && job.result?.unmatchedLines.length) job.notice += ` ${job.result.unmatchedLines.length}줄은 배정할 시간 공간이 부족해 남았습니다.`;
}

async function runPrecision(media: SyncMedia, videoPath: string, job: SyncJob, precise: NonNullable<ReturnType<typeof precisionPaths>>, ffmpeg: string) {
  const duration = media.durationSec ?? (await probeMediaInfo(videoPath)).durationSec;
  if (!duration || !Number.isFinite(duration) || duration <= 0 || duration > 1200) throw new Error("정밀 가사 싱크는 20분 이하의 노래 영상에서 사용할 수 있습니다.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-lyrics-precision-"));
  try {
    await scheduleWork(`lyrics-precision:${job.id}`, "가사 원문 정밀 정렬", async () => {
      if (job.controller.signal.aborted) return;
      job.status = "running"; job.notice = "정밀 정렬을 위한 오디오를 준비하고 있습니다.";
      const wav = path.join(tmp, "audio.wav"), input = path.join(tmp, "input.json"), output = path.join(tmp, "aligned.json");
      await run(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-i", videoPath, "-t", String(duration), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], job.controller.signal);
      const source = lyricsSource(job.sourceLyrics).reference.length ? job.sourceLyrics : job.result?.lyrics ?? job.sourceLyrics;
      const sourceAudio = path.join(tmp, "stereo.wav");
      if (precise.vocals) await run(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-i", videoPath, "-t", String(duration), "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", sourceAudio], job.controller.signal);
      fs.writeFileSync(input, JSON.stringify({ audio: wav, duration, lines: lyricsSource(source).lines,
        ...(job.retryBase ? { anchors: preciseRetryAnchors(job.retryBase) } : {}), ...(precise.vocals ? { vocals: true, sourceAudio } : {}) }), "utf8");
      job.notice = "원문 가사와 발음을 대조하고 누락 구간을 짧게 나눠 정밀 분석하고 있습니다.";
      await run(precise.python, ["-u", precise.script, "--model-dir", precise.modelDir, "--input", input, "--output", output], job.controller.signal, (progress, stage) => { job.progress = progress * .95; if (stage) job.notice = stage; });
      if (job.controller.signal.aborted) return;
      const data = JSON.parse(fs.readFileSync(output, "utf8")), rows = Array.isArray(data) ? data : data.lines;
      const previousCount = job.result?.matchedLines ?? 0;
      job.result = job.retryBase ? retryPreciseLyricsAlignment(job.retryBase, rows, duration) : preciseLyricsAlignment(source, rows, duration);
      job.status = "done"; job.progress = 1;
      job.notice = job.retryBase ? `미감지 구간 정밀 재분석 · ${job.result.matchedLines - previousCount}줄을 추가로 찾았습니다. 기존 시간은 유지했습니다. ${job.result.totalLines}줄 중 ${job.result.matchedLines}줄. 미리보기로 확인한 뒤 저장하세요.` : job.result.referenceFit
        ? `라이브 시간 보정 · 음성 기준점 ${job.result.referenceFit.anchorCount}개로 ${job.result.matchedLines}줄을 맞췄습니다. 영상 밖 가사 ${job.result.omittedLines?.length ?? 0}줄은 제외했습니다. 미리보기로 확인한 뒤 저장하세요.`
        : `원문 기준 정밀 정렬 · ${job.result.totalLines}줄 중 ${job.result.matchedLines}줄. 누락 구간과 기존 싱크를 다시 계산했습니다. 미리보기로 확인한 뒤 저장하세요.`;
      if (data.vocalUsed === true) job.notice += " 반주를 분리한 보컬도 함께 대조했습니다.";
      if (data.vocalFailed === true) job.notice += " 보컬 분리를 완료하지 못해 원음 분석 결과를 유지했습니다.";
      addEstimates(job, duration);
    });
  } finally {
    if (path.dirname(tmp) === os.tmpdir() && path.basename(tmp).startsWith("archive-lyrics-precision-")) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function runJob(media: SyncMedia, videoPath: string, job: SyncJob, whisper: { cli: string; model: string }, ffmpeg: string) {
  const duration = media.durationSec ?? (await probeMediaInfo(videoPath)).durationSec;
  if (!duration || !Number.isFinite(duration) || duration <= 0 || duration > 1200) throw new Error("자동 가사 싱크는 길이를 확인할 수 있는 20분 이하의 노래 영상에서 사용할 수 있습니다.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-lyrics-sync-"));
  try {
    const words: RecognizedWord[] = [];
    const ranges = job.retryBase ? lyricsRetryRanges(job.retryBase, duration) : [];
    const attempts = ranges.map(range => ({ range, words: [] as RecognizedWord[] }));
    const clips: { start: number; end: number; range?: LyricsRetryRange }[] = [];
    if (job.retryBase) {
      for (const range of ranges) for (let start = range.start; start < range.end; start += WINDOW - 6) {
        clips.push({ start: Math.max(0, start - 3), end: Math.min(duration, range.end + 3, start + WINDOW - 3), range });
      }
      if (!clips.length) throw new Error("재분석할 영상 구간이 없습니다. 기존 시간 가사는 유지합니다.");
    } else for (let start = 0; start < duration; start += WINDOW) clips.push({ start, end: Math.min(duration, start + WINDOW) });
    const count = clips.length;
    for (const [index, clip] of clips.entries()) {
      if (job.controller.signal.aborted) return;
      await scheduleWork(`lyrics-sync:${job.id}:${index}`, "노래 가사 자동 싱크", async () => {
        if (job.controller.signal.aborted) return;
        job.status = "running"; job.notice = `${job.retryBase ? "미감지 부분 재분석" : "영상의 노래 분석"} 중 · ${index + 1}/${count}구간`;
        const wav = path.join(tmp, "audio.wav"), out = path.join(tmp, "words");
        await run(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-ss", String(clip.start), "-t", String(clip.end - clip.start), "-i", videoPath, "-vn", "-ac", "1", "-ar", "16000",
          ...(job.retryBase ? ["-af", "highpass=f=100,lowpass=f=7500"] : []), "-c:a", "pcm_s16le", wav], job.controller.signal);
        // 단어별 구간을 받아 순서와 실제 인식 시각을 가사에 대조한다. 번역·외부 API는 사용하지 않는다.
        const target = clip.range?.text ?? "";
        const language = /[가-힣]/.test(target) && !/[ぁ-ゖァ-ヺ]/.test(target) ? "ko" : "auto";
        await run(whisper.cli, ["-m", whisper.model, "-f", wav, "-l", language, "-oj", "-of", out, "-ml", "1", "-sow", "-np", "-sns"], job.controller.signal);
        const data = JSON.parse(fs.readFileSync(`${out}.json`, "utf8"));
        for (const segment of Array.isArray(data.transcription) ? data.transcription : []) {
          const start = segment?.offsets?.from, end = segment?.offsets?.to;
          if (typeof start === "number" && typeof end === "number" && typeof segment.text === "string") {
            const word = { start: clip.start + start / 1000, end: clip.start + end / 1000, text: segment.text };
            if (clip.range) attempts.find(attempt => attempt.range === clip.range)!.words.push(word);
            else words.push(word);
          }
        }
        job.progress = (index + 1) / count * .9;
      });
    }
    if (job.controller.signal.aborted) return;
    job.notice = "인식한 단어와 원문 가사를 대조하고 있습니다.";
    const previousCount = job.result?.matchedLines ?? 0;
    job.result = job.retryBase ? retryLyricsAlignment(job.retryBase, attempts, duration) : alignLyrics(job.sourceLyrics, words, duration);
    job.status = "done"; job.progress = 1;
    job.notice = `${job.retryBase ? `${job.result.matchedLines - previousCount}줄을 추가로 찾았습니다. 기존 시간은 유지했습니다. ` : ""}${job.result.totalLines}줄 중 ${job.result.matchedLines}줄의 시간을 찾았습니다.${job.result.unmatchedLines.length && !job.fillEstimates ? " 확실히 대조되지 않은 줄은 표시하지 않습니다." : ""} 미리보기로 재생해 확인한 뒤 저장하세요.`;
    addEstimates(job, duration);
  } finally {
    // mkdtemp로 이 작업에 만든 임시 폴더만 정리한다.
    if (path.dirname(tmp) === os.tmpdir() && path.basename(tmp).startsWith("archive-lyrics-sync-")) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function run(command: string, args: string[], signal: AbortSignal, onProgress?: (progress: number, stage?: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("분석을 취소했습니다.")); return; }
    const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", onProgress ? "pipe" : "ignore", "pipe"] });
    try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    const cancel = () => child.kill();
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => child.kill(), (onProgress ? 30 : 10) * 60_000);
    let pending = "";
    child.stdout?.on("data", chunk => {
      pending = (pending + chunk.toString()).slice(-8192);
      const lines = pending.split("\n"); pending = lines.pop() ?? "";
      for (const line of lines) try {
        const data = JSON.parse(line);
        if (typeof data.progress === "number" && Number.isFinite(data.progress) && data.progress >= 0 && data.progress <= 1) onProgress?.(data.progress, typeof data.stage === "string" ? data.stage.slice(0, 200) : undefined);
      } catch {}
    });
    child.stderr?.on("data", () => { /* 원문·로컬 경로가 응답에 섞이지 않도록 실행 로그는 반환하지 않는다. */ });
    const clean = () => { clearTimeout(timer); signal.removeEventListener("abort", cancel); };
    child.once("error", () => { clean(); reject(new Error("로컬 음성 분석 프로그램을 실행하지 못했습니다.")); });
    child.once("close", code => {
      clean();
      if (code === 0 && !signal.aborted) resolve();
      else reject(new Error("음성 분석이 완료되지 않았습니다. 영상의 오디오와 분석기 설정을 확인해 주세요."));
    });
  });
}
