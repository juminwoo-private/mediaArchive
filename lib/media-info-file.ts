// 다른 PC의 서버와 저장 폴더(NAS)를 같이 쓸 때 영상 옆에 남기는 정보 파일 `영상이름.info.json` (서버 전용).
// 목록(DB)은 서버마다 따로라, 받은 서버가 정리한 인물·태그·메모·시크릿을 이 파일로 넘겨
// 다른 서버가 "NAS에서 새 영상 가져오기"로 가져갈 때 그대로 채운다 (lib/local-import.ts, lib/import-info.ts).
// 설정 "다른 PC의 서버와 이 폴더를 같이 씀"을 켠 서버만 쓴다.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { observeWork } from "@/lib/background-work";
import { isExternalLinkPath } from "@/lib/external-media";
import { recordedDateError } from "@/lib/local-date";
import { mediaInfoPath, partPath, resolveMediaPath } from "@/lib/media-files";
import { probeFileSystem, sharesStorage } from "@/lib/media-storage";
import type { SessionUser } from "@/lib/api-auth";

export interface MediaInfoFile {
  version: 1;
  /** 시크릿 영상. NAS에 접근할 수 있으면 누구나 열어 볼 수 있어 제목·메모·태그는 남기지 않고 숨김 여부와 인물만 남긴다 */
  hidden: boolean;
  title?: string;
  sourceUrl?: string;
  recordedAt?: string;
  person?: string;
  tags?: string[];
  memo?: string;
}

const infoSelect = {
  id: true, title: true, filePath: true, sourceUrl: true, recordedAt: true, memo: true, isHidden: true, deletedAt: true,
  person: { select: { name: true } }, tags: { select: { tag: { select: { name: true } } } },
} as const;
type InfoRow = { title: string; filePath: string; sourceUrl: string | null; recordedAt: Date | null; memo: string | null; isHidden: boolean;
  deletedAt: Date | null; person: { name: string } | null; tags: { tag: { name: string } }[] };

function toInfo(media: InfoRow): MediaInfoFile {
  const person = media.person?.name || undefined;
  if (media.isHidden) return { version: 1, hidden: true, ...(person ? { person } : {}) };
  return {
    version: 1, hidden: false, title: media.title,
    ...(media.sourceUrl ? { sourceUrl: media.sourceUrl } : {}),
    ...(media.recordedAt ? { recordedAt: media.recordedAt.toISOString().slice(0, 10) } : {}),
    ...(person ? { person } : {}),
    tags: media.tags.map(item => item.tag.name),
    ...(media.memo ? { memo: media.memo } : {}),
  };
}

const localVideo = (media: { filePath: string; deletedAt: Date | null }) => Boolean(media.filePath) && !isExternalLinkPath(media.filePath) && !media.deletedAt;

const infoQueue = globalThis as unknown as { __mediaInfoQueue?: Promise<void> };

/** 정보 파일 하나를 쓴다 (요청별 고유 임시 파일에 쓴 뒤 이름을 바꿔, 동시 쓰기 경합과 반쯤 쓰인 파일 노출을 막는다) */
async function writeInfo(media: InfoRow): Promise<boolean> {
  if (!localVideo(media)) return false;
  const target = mediaInfoPath(media.filePath);
  const temp = partPath(target).replace(/(\.[^.\\/]+)$/, `-${randomUUID().slice(0, 8)}$1`);
  const done = await probeFileSystem(fs.promises.writeFile(temp, JSON.stringify(toInfo(media), null, 2), "utf8")
    .then(() => fs.promises.rename(temp, target))
    .then(() => true, () => { fs.promises.rm(temp, { force: true }).catch(() => {}); return false; }));
  return done === true;
}

/** 영상 정보가 바뀐 뒤 정보 파일을 다시 쓴다. 일괄 작업이 NAS에 몰리지 않게 한 줄로 하나씩, 쓰기 직전 DB 상태를 다시 읽어 기록한다 */
export function refreshInfoFiles(ids: readonly string[]) {
  const uniqueIds = [...new Set(ids)].filter(Boolean);
  if (!uniqueIds.length) return;
  infoQueue.__mediaInfoQueue = (infoQueue.__mediaInfoQueue ?? Promise.resolve()).then(async () => {
    if (!await sharesStorage()) return;
    for (const id of uniqueIds) {
      const row = await prisma.media.findUnique({ where: { id }, select: infoSelect });
      if (row) await writeInfo(row);
    }
  }).catch(error => {
    console.warn("[info-file] 정보 파일을 쓰지 못했습니다:", error instanceof Error ? error.message : error);
  });
}

/** 같이 쓰기를 켜기 전에 받은 영상의 정보 파일을 한 번에 만든다 (이미 있으면 그대로 둠) */
export async function writeMissingInfoFiles(user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 사용할 수 있습니다.");
  if (!await sharesStorage()) throw new Error("\"다른 PC의 서버와 이 폴더를 같이 씀\"을 켜고 저장한 뒤 사용하세요.");
  return observeWork(`info-files:${randomUUID()}`, "NAS에 정보 파일 남기기", async () => {
    const rows = (await prisma.media.findMany({ where: { deletedAt: null }, select: infoSelect })).filter(localVideo);
    let written = 0, existing = 0, failed = 0;
    for (const row of rows) {
      const exists = await probeFileSystem(fs.promises.access(mediaInfoPath(row.filePath)).then(() => true, () => false));
      if (exists) { existing++; continue; }
      // 영상 파일이 없는 영상(옮겼거나 NAS가 끊긴 것)은 남길 곳이 없으니 건너뛴다
      const video = await probeFileSystem(fs.promises.access(resolveMediaPath(row.filePath)).then(() => true, () => false));
      if (!video) continue;
      if (await writeInfo(row)) written++;
      else failed++;
    }
    return { written, existing, failed };
  }, result => result.failed > 0);
}

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;

/** 영상 옆의 정보 파일을 읽는다. 없거나 모양이 다르면 null (다른 서버가 쓴 것이라 값 하나하나 확인한다) */
export async function readInfoFile(videoPath: string): Promise<MediaInfoFile | null> {
  const raw = await probeFileSystem(fs.promises.readFile(mediaInfoPath(videoPath), "utf8").catch(() => null));
  if (!raw) return null;
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== "object" || data.version !== 1 || typeof data.hidden !== "boolean") return null;
  const recordedAt = text(data.recordedAt, 10);
  const sourceUrl = text(data.sourceUrl, 2000);
  const tags = Array.isArray(data.tags) ? data.tags.map(tag => text(tag, 50)).filter((tag): tag is string => Boolean(tag)).slice(0, 30) : undefined;
  return {
    version: 1, hidden: data.hidden,
    ...(text(data.title, 300) ? { title: text(data.title, 300) } : {}),
    ...(sourceUrl && /^https?:\/\//i.test(sourceUrl) ? { sourceUrl } : {}),
    ...(recordedAt && /^\d{4}-\d{2}-\d{2}$/.test(recordedAt) && !recordedDateError(recordedAt) ? { recordedAt } : {}),
    ...(text(data.person, 100) ? { person: text(data.person, 100) } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(text(data.memo, 5000) ? { memo: text(data.memo, 5000) } : {}),
  };
}
