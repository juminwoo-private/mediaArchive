import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { findFfmpeg } from "@/lib/downloader";
import { AUDIO_EXTENSIONS, resolveMediaPath } from "@/lib/media-files";
import { candidateTimes, type OutfitBounds } from "@/lib/outfits-shared";

interface Frame { timeSec: number; image: Buffer; }
interface Ticket { mediaId: string; userId: string; expires: number; frames: Frame[]; }
const globalCapture = globalThis as unknown as { __outfitCapture?: { busy: boolean; tickets: Map<string, Ticket> } };
const state = globalCapture.__outfitCapture ??= { busy: false, tickets: new Map() };
const MAX_IMAGE_BYTES = 1024 * 1024;

async function withCapture<T>(run: () => Promise<T>): Promise<T> {
  if (state.busy) throw new Error("다른 사진을 추출 중입니다. 잠시 후 다시 시도해 주세요");
  state.busy = true;
  try { return await run(); } finally { state.busy = false; }
}

function extractFrame(filePath: string, timeSec: number, bounds?: OutfitBounds): Promise<Buffer> {
  const ffmpeg = findFfmpeg();
  const fullPath = resolveMediaPath(filePath);
  if (!ffmpeg || !fs.existsSync(fullPath) || AUDIO_EXTENSIONS.has(path.extname(fullPath).toLowerCase())) throw new Error("영상 파일과 FFmpeg 설치를 확인해 주세요");
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", String(timeSec), "-i", fullPath,
      "-map", "0:v:0", "-an", "-sn", "-frames:v", "1", "-vf", (bounds ? cropFilter(bounds) + "," : "") + "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease",
      "-threads", "2", "-q:v", "4", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 40_000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_IMAGE_BYTES) { failed = true; child.kill(); } else chunks.push(chunk);
    });
    child.once("error", () => { clearTimeout(timer); reject(new Error("사진 추출기를 실행하지 못했습니다")); });
    child.once("close", code => {
      clearTimeout(timer);
      const image = Buffer.concat(chunks);
      if (failed || code !== 0 || image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8) reject(new Error("이 장면의 사진을 추출하지 못했습니다. 다른 시각에서 다시 시도해 주세요"));
      else resolve(image);
    });
  });
}

export const captureOutfitFrame = (filePath: string, timeSec: number) => withCapture(() => extractFrame(filePath, timeSec));
export const captureOutfitDetail = (filePath: string, timeSec: number, bounds: OutfitBounds) => withCapture(() => extractFrame(filePath, timeSec, bounds));
const cropFilter = (bounds: OutfitBounds) => `crop=w='max(2,trunc(iw*${bounds.width}/2)*2)':h='max(2,trunc(ih*${bounds.height}/2)*2)':x='trunc(iw*${bounds.x}/2)*2':y='trunc(ih*${bounds.y}/2)*2'`;

/** 선택한 인물만 분석하도록 저장된 사진을 메모리에서 자른다. 원본은 유지한다. */
export async function cropOutfitPerson(image: Uint8Array, bounds: OutfitBounds): Promise<Buffer> {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error("인물 영역 분석에 필요한 FFmpeg를 확인해 주세요");
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-vf",
      cropFilter(bounds),
      "-threads", "2", "-q:v", "4", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 15_000);
    child.stdin.on("error", () => { /* 실패는 close에서 보고한다 */ });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) { failed = true; child.kill(); } else chunks.push(chunk);
    });
    child.once("error", () => { clearTimeout(timer); reject(new Error("인물 사진을 자르지 못했습니다")); });
    child.once("close", code => {
      clearTimeout(timer);
      const result = Buffer.concat(chunks);
      if (failed || code !== 0 || result.length < 4 || result[0] !== 0xff || result[1] !== 0xd8) reject(new Error("인물 영역을 확인한 뒤 다시 분석해 주세요"));
      else resolve(result);
    });
    child.stdin.end(Buffer.from(image));
  });
}

export async function createOutfitCandidates(media: { id: string; filePath: string; durationSec: number | null }, userId: string) {
  const times = candidateTimes(media.durationSec ?? 0);
  if (!times.length) throw new Error("영상 길이가 없습니다. 현재 장면 저장을 사용해 주세요");
  return withCapture(async () => {
    for (const [key, ticket] of state.tickets) if (ticket.expires < Date.now()) state.tickets.delete(key);
    while (state.tickets.size >= 10) state.tickets.delete(state.tickets.keys().next().value!);
    const frames: Frame[] = [];
    for (const timeSec of times) frames.push({ timeSec, image: await extractFrame(media.filePath, timeSec) });
    const ticket = randomUUID();
    state.tickets.set(ticket, { mediaId: media.id, userId, expires: Date.now() + 10 * 60_000, frames });
    return { ticket, candidates: frames.map(({ timeSec }, index) => ({ timeSec, imageUrl: `/api/media/${media.id}/outfits/candidates?ticket=${ticket}&frame=${index}` })) };
  });
}

export function candidateFrame(mediaId: string, userId: string, ticket: unknown, index: unknown): Frame | null {
  if (typeof ticket !== "string" || !Number.isInteger(index)) return null;
  const item = state.tickets.get(ticket);
  if (!item || item.expires < Date.now() || item.mediaId !== mediaId || item.userId !== userId) return null;
  return item.frames[index as number] ?? null;
}
