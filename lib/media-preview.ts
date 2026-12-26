// 탐색 막대 썸네일 미리보기 (서버 전용).
// 영상 하나에 작은 장면 이미지를 가로 10 × 세로 10장 이어 붙인 JPG 한 장을 만든다 (영상과 같은 폴더의 `영상이름.preview.jpg`).
// 처음 재생할 때 만들기 시작하고, 다 만들어지면 다음 재생부터 보인다.
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { findFfmpeg } from "@/lib/downloader";
import { AUDIO_EXTENSIONS, partPath, previewImagePath, publishPart, resolveMediaPath } from "@/lib/media-files";
import { scheduleWork } from "@/lib/background-work";
import { probeFileSystem } from "@/lib/filesystem-probe";

export const PREVIEW_COLUMNS = 10;
export const PREVIEW_ROWS = 10;
export const PREVIEW_TILE_WIDTH = 160;
export const PREVIEW_TILE_HEIGHT = 90;
// 장면 사이 간격의 최소값(초). 짧은 영상은 장면이 100장보다 적다
const MIN_INTERVAL_SEC = 2;

/** 장면 사이 간격(초). 영상 길이와 장면 수(100장)로 정해져 화면과 서버가 같은 값을 쓴다 */
export const previewInterval = (durationSec: number) => Math.max(MIN_INTERVAL_SEC, Math.ceil(durationSec / (PREVIEW_COLUMNS * PREVIEW_ROWS)));

export interface PreviewInfo {
  src: string;
  interval: number;
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
}

interface PreviewMedia {
  id: string;
  filePath: string;
  durationSec: number | null;
}

/**
 * 만들어 둔 미리보기가 있으면 화면에 넘길 정보 (주소에 파일 수정 시각을 붙여 다시 만들면 새로 받게 한다).
 * 미리보기는 영상 옆(NAS)에 있어 비동기로 3초까지만 확인한다 — 동기 확인은 NAS가 바쁠 때 서버 전체를 멈춘다
 */
export async function getPreviewInfo(media: PreviewMedia): Promise<PreviewInfo | null> {
  if (!media.durationSec || !media.filePath) return null;
  const stat = await probeFileSystem(fs.promises.stat(previewImagePath(media.filePath)).catch(() => null));
  if (!stat) return null;
  return {
    src: `/api/stream?id=${media.id}&type=preview&v=${Math.round(stat.mtimeMs)}`,
    interval: previewInterval(media.durationSec),
    columns: PREVIEW_COLUMNS,
    rows: PREVIEW_ROWS,
    tileWidth: PREVIEW_TILE_WIDTH,
    tileHeight: PREVIEW_TILE_HEIGHT,
  };
}

// 만드는 중이거나 실패한 영상 (실패는 일정 시간 동안만 재시도 생략). CPU를 덜 쓰도록 한 번에 하나씩 만든다
const FAILED_TTL_MS = 30 * 60_000;
const MAX_PENDING_PREVIEWS = 20;
const MAX_FAILED_ENTRIES = 500;
const globalPreview = globalThis as unknown as {
  __mediaPreview?: { pending: Set<string>; failed: Map<string, number> | Set<string>; chain: Promise<void> };
};
const state = globalPreview.__mediaPreview ??= { pending: new Set(), failed: new Map<string, number>(), chain: Promise.resolve() };
if (!(state.failed instanceof Map)) state.failed = new Map<string, number>();

export type PreviewStatus = "ready" | "pending" | "unavailable";

/** 미리보기가 없으면 만들기를 대기열에 넣는다 */
export async function requestPreview(media: PreviewMedia, retry = false): Promise<PreviewStatus> {
  if (await getPreviewInfo(media)) return "ready";
  const videoPath = media.filePath ? resolveMediaPath(media.filePath) : "";
  const ffmpeg = findFfmpeg();
  if (!media.durationSec || !videoPath || AUDIO_EXTENSIONS.has(path.extname(videoPath).toLowerCase()) || !ffmpeg
    || !await probeFileSystem(fs.promises.access(videoPath).then(() => true, () => false))) {
    return "unavailable";
  }
  const failedMap = state.failed as Map<string, number>;
  if (retry) failedMap.delete(media.id);
  const failedAt = failedMap.get(media.id);
  if (failedAt !== undefined) {
    if (Date.now() - failedAt < FAILED_TTL_MS) return "unavailable";
    failedMap.delete(media.id);
  }
  if (state.pending.has(media.id)) return "pending";
  if (state.pending.size >= MAX_PENDING_PREVIEWS) return "unavailable";

  state.pending.add(media.id);
  const durationSec = media.durationSec;
  state.chain = state.chain
    .then(() => scheduleWork(`preview:${media.id}`, "장면 미리보기", () => buildPreview(ffmpeg, videoPath, previewImagePath(media.filePath), previewInterval(durationSec))))
    .catch(error => {
      failedMap.delete(media.id);
      failedMap.set(media.id, Date.now());
      while (failedMap.size > MAX_FAILED_ENTRIES) {
        const oldest = failedMap.keys().next().value;
        if (oldest === undefined) break;
        failedMap.delete(oldest);
      }
      console.error("[preview] failed:", media.id, error instanceof Error ? error.message : error);
    })
    .finally(() => { state.pending.delete(media.id); });
  return "pending";
}

/** 키프레임만 읽어(-skip_frame nokey) 빠르게 장면을 뽑고, 한 장으로 이어 붙인다 */
function buildPreview(ffmpeg: string, videoPath: string, outPath: string, interval: number): Promise<void> {
  const tempPath = partPath(outPath);
  const filter = [
    `fps=1/${interval}`,
    `scale=${PREVIEW_TILE_WIDTH}:${PREVIEW_TILE_HEIGHT}:force_original_aspect_ratio=decrease`,
    `pad=${PREVIEW_TILE_WIDTH}:${PREVIEW_TILE_HEIGHT}:(ow-iw)/2:(oh-ih)/2`,
    `tile=${PREVIEW_COLUMNS}x${PREVIEW_ROWS}`,
  ].join(",");
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-skip_frame", "nokey", "-i", videoPath, "-an", "-sn", "-vf", filter, "-frames:v", "1", "-q:v", "5", tempPath];
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = "";
    proc.stderr?.on("data", (d: Buffer) => { stderr = (stderr + d.toString()).slice(-400); });
    proc.on("error", reject);
    proc.on("close", code => {
      try {
        if (code === 0 && fs.existsSync(tempPath)) {
          publishPart(tempPath, outPath);
          resolve();
        } else {
          try { fs.unlinkSync(tempPath); } catch {}
          reject(new Error(`ffmpeg exit ${code}: ${stderr}`));
        }
      } catch (error) {
        try { fs.unlinkSync(tempPath); } catch {}
        reject(error);
      }
    });
  });
}
