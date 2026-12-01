// 영상 구간 마커와 원본 챕터 (서버 전용). 표·칸은 기존 DB에 자동으로 만들어 prisma db push 없이 동작한다.
import { prisma } from "@/lib/prisma";

export const MAX_MARKERS_PER_MEDIA = 20;
export const MARKER_LABEL_MAX = 30;
export const MARKER_MIN_SEC = 1;
export const MARKER_MAX_SEC = 300;
export const DEFAULT_MARKER_LABEL = "킬링파트";
// 챕터는 원본(YouTube 등)에서 가져오므로 길이 제한이 없고, 이름·개수만 넉넉히 자른다
export const MAX_CHAPTERS_PER_MEDIA = 100;
export const CHAPTER_LABEL_MAX = 100;

export type MarkerKind = "segment" | "chapter";

let ready: Promise<void> | undefined;

// prisma/schema.prisma의 MediaMarker와 같은 정의 (prisma migrate diff 출력)
const CREATE_TABLE = [
  `CREATE TABLE IF NOT EXISTS "MediaMarker" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mediaId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'segment',
    "label" TEXT NOT NULL,
    "startSec" REAL NOT NULL,
    "endSec" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaMarker_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "MediaMarker_mediaId_idx" ON "MediaMarker"("mediaId")`,
  `CREATE INDEX IF NOT EXISTS "MediaMarker_mediaId_startSec_idx" ON "MediaMarker"("mediaId", "startSec")`,
];

export function ensureMarkerSchema(): Promise<void> {
  ready ??= (async () => {
    for (const sql of CREATE_TABLE) await prisma.$executeRawUnsafe(sql);
    // 챕터 기능 전에 만들어진 표에는 kind 칸이 없다
    const columns = await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("MediaMarker")`);
    if (!columns.some(c => c.name === "kind")) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "MediaMarker" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'segment'`);
    }
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}

const MARKER_SELECT = { id: true, label: true, startSec: true, endSec: true } as const;

/** 한 영상의 구간과 챕터 (시작 순) */
export async function getMarkers(mediaId: string) {
  await ensureMarkerSchema();
  const rows = await prisma.mediaMarker.findMany({ where: { mediaId }, orderBy: { startSec: "asc" }, select: { kind: true, ...MARKER_SELECT } });
  const pick = (kind: MarkerKind) => rows.filter(r => r.kind === kind).map(r => ({ id: r.id, label: r.label, startSec: r.startSec, endSec: r.endSec }));
  return { segments: pick("segment"), chapters: pick("chapter") };
}

/** 영상별 첫 구간 (쇼츠 하이라이트용, 챕터는 쓰지 않음) */
export async function getFirstMarkers(mediaIds?: string[]): Promise<Map<string, { label: string; startSec: number; endSec: number }>> {
  if (mediaIds && mediaIds.length === 0) return new Map();
  await ensureMarkerSchema();
  const rows = await prisma.mediaMarker.findMany({
    where: { kind: "segment", ...(mediaIds ? { mediaId: { in: mediaIds } } : {}) },
    orderBy: { startSec: "asc" },
    select: { mediaId: true, ...MARKER_SELECT },
  });
  const first = new Map<string, { label: string; startSec: number; endSec: number }>();
  for (const { mediaId, label, startSec, endSec } of rows) if (!first.has(mediaId)) first.set(mediaId, { label, startSec, endSec });
  return first;
}

/** 홈 검색용: 영상별 구간·챕터 이름과 시작 시각 */
export async function getMarkerLabels(): Promise<Map<string, { label: string; startSec: number }[]>> {
  await ensureMarkerSchema();
  const rows = await prisma.mediaMarker.findMany({ orderBy: { startSec: "asc" }, select: { mediaId: true, label: true, startSec: true } });
  const byMedia = new Map<string, { label: string; startSec: number }[]>();
  for (const { mediaId, label, startSec } of rows) {
    const list = byMedia.get(mediaId) ?? [];
    list.push({ label, startSec });
    byMedia.set(mediaId, list);
  }
  return byMedia;
}

export interface ChapterInput {
  label: string;
  startSec: number;
  endSec: number;
}

/**
 * yt-dlp 정보의 chapters([{ start_time, end_time, title }])를 저장할 형태로 바꾼다.
 * 시각이 잘못된 항목은 빼고, 이름이 없으면 "챕터 N"으로 둔다.
 */
export function parseChapters(raw: unknown): ChapterInput[] {
  if (!Array.isArray(raw)) return [];
  const chapters: ChapterInput[] = [];
  for (const item of raw) {
    const startSec = Number(item?.start_time);
    const endSec = Number(item?.end_time);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) continue;
    const label = String(item?.title ?? "").trim().slice(0, CHAPTER_LABEL_MAX) || `챕터 ${chapters.length + 1}`;
    chapters.push({ label, startSec, endSec });
  }
  return chapters.sort((a, b) => a.startSec - b.startSec).slice(0, MAX_CHAPTERS_PER_MEDIA);
}

// 개발 서버 핫 리로드에도 수동 편집 기록이 유지되도록 globalThis에 보관한다.
const globalMarkers = globalThis as unknown as { __manuallyEditedChapterMediaIds?: Set<string> };
const manuallyEditedChapters: Set<string> = globalMarkers.__manuallyEditedChapterMediaIds ??= new Set<string>();

/** 사용자가 챕터를 직접 수정·전체 삭제·개별 삭제했을 때 표시해 진행 중인 자동 챕터 수집이 덮어쓰지 못하게 한다. */
export function markChaptersManuallyEdited(mediaId: string): void {
  manuallyEditedChapters.add(mediaId);
}

export function clearChapterManualEditMarkForTest(mediaId?: string): void {
  if (mediaId) manuallyEditedChapters.delete(mediaId);
  else manuallyEditedChapters.clear();
}

/** 영상의 챕터를 통째로 바꾼다 (구간은 그대로) */
export async function saveChapters(mediaId: string, chapters: ChapterInput[]): Promise<void> {
  await ensureMarkerSchema();
  await prisma.$transaction([
    prisma.mediaMarker.deleteMany({ where: { mediaId, kind: "chapter" } }),
    prisma.mediaMarker.createMany({ data: chapters.map(c => ({ mediaId, kind: "chapter", ...c })) }),
  ]);
}

/**
 * 백그라운드 자동 챕터 수집용 안전 저장.
 * 수동 편집·삭제 이력이 있거나, 이미 챕터가 존재하거나, 영상이 삭제되었으면 덮어쓰지 않고 false를 반환한다.
 */
export async function saveChaptersIfUntouched(mediaId: string, chapters: ChapterInput[]): Promise<boolean> {
  if (chapters.length === 0 || manuallyEditedChapters.has(mediaId)) return false;
  await ensureMarkerSchema();
  return prisma.$transaction(async tx => {
    if (manuallyEditedChapters.has(mediaId)) return false;
    const media = await tx.media.findUnique({ where: { id: mediaId }, select: { id: true } });
    if (!media) return false;
    const existingCount = await tx.mediaMarker.count({ where: { mediaId, kind: "chapter" } });
    if (existingCount > 0) return false;
    await tx.mediaMarker.createMany({ data: chapters.map(c => ({ mediaId, kind: "chapter", ...c })) });
    return true;
  });
}
