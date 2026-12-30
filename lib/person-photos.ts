// 인물 사진첩 DB·파일 저장 헬퍼 (서버 전용)
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isAdmin, type SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { PUBLIC_MEDIA_DIR, resolveMediaPath } from "@/lib/media-files";
import {
  normalizePhotoCategory,
  personPhotoSrc,
  type PersonPhotoItem,
  type PhotoCategory,
} from "@/lib/person-photo-shared";

export const MAX_PERSON_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_PHOTO_CAPTION = 200;
/** 휴대폰 고화소 사진(2억 화소)까지 크기를 읽고 줄인다 */
export const MAX_PHOTO_PIXELS = 200_000_000;
export const PHOTO_RESIZE_LIMITS = { bytes: MAX_PERSON_PHOTO_BYTES, pixels: MAX_PHOTO_PIXELS };

export const PERSON_PHOTO_FORMATS = [
  { ext: ".jpg", type: "image/jpeg", test: (b: Buffer) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: ".png", type: "image/png", test: (b: Buffer) => b.length >= 4 && b.subarray(0, 4).toString("hex") === "89504e47" },
  { ext: ".webp", type: "image/webp", test: (b: Buffer) => b.length >= 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
  { ext: ".gif", type: "image/gif", test: (b: Buffer) => b.length >= 6 && (b.subarray(0, 6).toString() === "GIF87a" || b.subarray(0, 6).toString() === "GIF89a") },
] as const;

export const PERSON_PHOTO_ROOT = path.join(/* turbopackIgnore: true */ PUBLIC_MEDIA_DIR, "person-photos");

export function detectPhotoFormat(bytes: Buffer) {
  return PERSON_PHOTO_FORMATS.find(f => f.test(bytes)) ?? null;
}

export function isWithinPersonPhotoRoot(fullPath: string): boolean {
  const rel = path.relative(path.resolve(/* turbopackIgnore: true */ PERSON_PHOTO_ROOT), path.resolve(/* turbopackIgnore: true */ fullPath));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

interface PersonPhotoRow {
  id: string;
  personId: string;
  userId: string | null;
  filePath: string;
  width: number | null;
  height: number | null;
  fileSize: number;
  category: string;
  caption: string;
  takenAt: string | null;
  sourceUrl: string | null;
  sourcePageUrl: string | null;
  sha256: string;
  createdAt: string;
}

let schemaReady: Promise<void> | undefined;

const CREATE_PHOTO_TABLE = `CREATE TABLE IF NOT EXISTS "PersonPhoto" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "personId" TEXT NOT NULL REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "filePath" TEXT NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "fileSize" INTEGER NOT NULL DEFAULT 0,
  "category" TEXT NOT NULL DEFAULT 'other',
  "caption" TEXT NOT NULL DEFAULT '',
  "takenAt" TEXT,
  "sourceUrl" TEXT,
  "sourcePageUrl" TEXT,
  "sha256" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL
)`;

const CREATE_PHOTO_IDX = `CREATE INDEX IF NOT EXISTS "PersonPhoto_personId_createdAt_idx" ON "PersonPhoto"("personId", "createdAt" DESC)`;
const CREATE_PHOTO_SHA_IDX = `CREATE UNIQUE INDEX IF NOT EXISTS "PersonPhoto_personId_sha256_idx" ON "PersonPhoto"("personId", "sha256")`;

export function ensurePersonPhotoSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await prisma.$executeRawUnsafe(CREATE_PHOTO_TABLE);
    await prisma.$executeRawUnsafe(CREATE_PHOTO_IDX);
    await prisma.$executeRawUnsafe(CREATE_PHOTO_SHA_IDX);
  })().catch(error => {
    schemaReady = undefined;
    throw error;
  });
  return schemaReady;
}

export function toPersonPhotoItem(row: PersonPhotoRow): PersonPhotoItem {
  return {
    id: row.id,
    personId: row.personId,
    userId: row.userId,
    width: row.width,
    height: row.height,
    fileSize: row.fileSize,
    category: normalizePhotoCategory(row.category),
    caption: row.caption ?? "",
    takenAt: row.takenAt ?? null,
    sourceUrl: row.sourceUrl ?? null,
    sourcePageUrl: row.sourcePageUrl ?? null,
    createdAt: row.createdAt,
    src: personPhotoSrc(row.personId, row.id),
    thumbSrc: personPhotoSrc(row.personId, row.id, 480),
  };
}

/** 비공개 영상만 있는 인물의 사진을 일반 사용자·비시크릿 상태에서 숨긴다 */
export async function canAccessPersonPhotos(user: SessionUser | null, personId: string): Promise<boolean> {
  if (isAdmin(user) && user?.secretMode !== false) return true;
  const visibleCount = await prisma.media.count({ where: { personId, AND: visibleMediaWhere(user) } });
  if (visibleCount > 0) return true;
  const totalCount = await prisma.media.count({ where: { personId } });
  return totalCount === 0;
}

export function canEditPersonPhoto(user: SessionUser | null, photo: { userId: string | null }): boolean {
  return Boolean(user && (user.role === "ADMIN" || (photo.userId && photo.userId === user.id)));
}

export function normalizeTakenAt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return trimmed;
}

export function normalizeCaption(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_PHOTO_CAPTION);
}

export async function listPersonPhotos(personId: string): Promise<PersonPhotoItem[]> {
  await ensurePersonPhotoSchema();
  const rows = await prisma.$queryRaw<PersonPhotoRow[]>`
    SELECT "id", "personId", "userId", "filePath", "width", "height", "fileSize",
           "category", "caption", "takenAt", "sourceUrl", "sourcePageUrl", "sha256", "createdAt"
    FROM "PersonPhoto"
    WHERE "personId" = ${personId}
    ORDER BY "createdAt" DESC
  `;
  return rows.map(toPersonPhotoItem);
}

/** 화면에 넘길 목록. 사진을 볼 수 없는 사용자에게는 메모·출처도 나가지 않게 null을 준다 */
export async function listVisiblePersonPhotos(user: SessionUser | null, personId: string): Promise<PersonPhotoItem[] | null> {
  return (await canAccessPersonPhotos(user, personId)) ? listPersonPhotos(personId) : null;
}

export async function getPersonPhotoRow(personId: string, photoId: string): Promise<PersonPhotoRow | null> {
  await ensurePersonPhotoSchema();
  const rows = await prisma.$queryRaw<PersonPhotoRow[]>`
    SELECT "id", "personId", "userId", "filePath", "width", "height", "fileSize",
           "category", "caption", "takenAt", "sourceUrl", "sourcePageUrl", "sha256", "createdAt"
    FROM "PersonPhoto"
    WHERE "id" = ${photoId} AND "personId" = ${personId}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function listSavedSourceUrls(personId: string): Promise<Set<string>> {
  await ensurePersonPhotoSchema();
  const rows = await prisma.$queryRaw<{ sourceUrl: string | null }[]>`
    SELECT "sourceUrl" FROM "PersonPhoto" WHERE "personId" = ${personId} AND "sourceUrl" IS NOT NULL
  `;
  return new Set(rows.map(r => r.sourceUrl).filter((u): u is string => Boolean(u)));
}

async function readImageDimensions(bytes: Buffer): Promise<{ width: number | null; height: number | null }> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS }).metadata();
    const swapped = (meta.orientation ?? 1) >= 5;
    const width = (swapped ? meta.height : meta.width) ?? null;
    const height = (swapped ? meta.width : meta.height) ?? null;
    return {
      width: width && Number.isFinite(width) ? width : null,
      height: height && Number.isFinite(height) ? height : null,
    };
  } catch {
    return { width: null, height: null };
  }
}

export class PersonPhotoError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
    this.name = "PersonPhotoError";
  }
}

export interface SavePersonPhotoInput {
  personId: string;
  userId: string;
  bytes: Buffer;
  category?: PhotoCategory;
  caption?: string;
  takenAt?: string | null;
  sourceUrl?: string | null;
  sourcePageUrl?: string | null;
}

export async function savePersonPhotoBuffer(input: SavePersonPhotoInput): Promise<{ photo: PersonPhotoItem; duplicate: boolean }> {
  await ensurePersonPhotoSchema();
  if (!input.bytes.length) throw new PersonPhotoError("빈 이미지 파일입니다.", 400);
  if (input.bytes.length > MAX_PERSON_PHOTO_BYTES) {
    throw new PersonPhotoError("사진은 한 장당 15MB 이하만 저장할 수 있습니다.", 400);
  }
  const format = detectPhotoFormat(input.bytes);
  if (!format) {
    throw new PersonPhotoError("JPG, PNG, WebP, GIF 사진만 저장할 수 있습니다.", 400);
  }

  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const existing = await prisma.$queryRaw<PersonPhotoRow[]>`
    SELECT "id", "personId", "userId", "filePath", "width", "height", "fileSize",
           "category", "caption", "takenAt", "sourceUrl", "sourcePageUrl", "sha256", "createdAt"
    FROM "PersonPhoto"
    WHERE "personId" = ${input.personId} AND "sha256" = ${sha256}
    LIMIT 1
  `;
  if (existing[0]) {
    return { photo: toPersonPhotoItem(existing[0]), duplicate: true };
  }

  const id = randomUUID();
  const safePersonDir = input.personId.replace(/[^\w-]/g, "");
  const fileName = `${id}${format.ext}`;
  const storedPath = `/media/person-photos/${safePersonDir}/${fileName}`;
  const fullPath = resolveMediaPath(storedPath);
  if (!isWithinPersonPhotoRoot(fullPath)) {
    throw new PersonPhotoError("잘못된 저장 경로입니다.", 400);
  }

  const { width, height } = await readImageDimensions(input.bytes);
  const category = normalizePhotoCategory(input.category);
  const caption = normalizeCaption(input.caption);
  const takenAt = normalizeTakenAt(input.takenAt);
  const createdAt = new Date().toISOString();

  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.promises.writeFile(fullPath, input.bytes);

  try {
    await prisma.$executeRaw`
      INSERT INTO "PersonPhoto" (
        "id", "personId", "userId", "filePath", "width", "height", "fileSize",
        "category", "caption", "takenAt", "sourceUrl", "sourcePageUrl", "sha256", "createdAt"
      ) VALUES (
        ${id}, ${input.personId}, ${input.userId}, ${storedPath}, ${width}, ${height}, ${input.bytes.length},
        ${category}, ${caption}, ${takenAt}, ${input.sourceUrl ?? null}, ${input.sourcePageUrl ?? null}, ${sha256}, ${createdAt}
      )
    `;
  } catch (error) {
    await fs.promises.rm(fullPath, { force: true }).catch(() => {});
    // 동시 요청으로 같은 sha256이 먼저 들어간 경우 기존 사진 반환
    const raced = await prisma.$queryRaw<PersonPhotoRow[]>`
      SELECT "id", "personId", "userId", "filePath", "width", "height", "fileSize",
             "category", "caption", "takenAt", "sourceUrl", "sourcePageUrl", "sha256", "createdAt"
      FROM "PersonPhoto"
      WHERE "personId" = ${input.personId} AND "sha256" = ${sha256}
      LIMIT 1
    `;
    if (raced[0]) {
      return { photo: toPersonPhotoItem(raced[0]), duplicate: true };
    }
    throw error;
  }

  const saved: PersonPhotoRow = {
    id,
    personId: input.personId,
    userId: input.userId,
    filePath: storedPath,
    width,
    height,
    fileSize: input.bytes.length,
    category,
    caption,
    takenAt,
    sourceUrl: input.sourceUrl ?? null,
    sourcePageUrl: input.sourcePageUrl ?? null,
    sha256,
    createdAt,
  };
  return { photo: toPersonPhotoItem(saved), duplicate: false };
}

export async function updatePersonPhoto(
  personId: string,
  photoId: string,
  patch: { category?: unknown; caption?: unknown; takenAt?: unknown },
): Promise<PersonPhotoItem | null> {
  await ensurePersonPhotoSchema();
  const current = await getPersonPhotoRow(personId, photoId);
  if (!current) return null;

  const nextCategory = patch.category !== undefined ? normalizePhotoCategory(patch.category) : normalizePhotoCategory(current.category);
  const nextCaption = patch.caption !== undefined ? normalizeCaption(patch.caption) : current.caption;
  const nextTakenAt = patch.takenAt !== undefined
    ? (patch.takenAt === null || patch.takenAt === "" ? null : normalizeTakenAt(patch.takenAt))
    : current.takenAt;

  await prisma.$executeRaw`
    UPDATE "PersonPhoto"
    SET "category" = ${nextCategory}, "caption" = ${nextCaption}, "takenAt" = ${nextTakenAt}
    WHERE "id" = ${photoId} AND "personId" = ${personId}
  `;
  return toPersonPhotoItem({
    ...current,
    category: nextCategory,
    caption: nextCaption,
    takenAt: nextTakenAt,
  });
}

export async function deletePersonPhoto(personId: string, photoId: string): Promise<boolean> {
  await ensurePersonPhotoSchema();
  const row = await getPersonPhotoRow(personId, photoId);
  if (!row) return false;
  await prisma.$executeRaw`DELETE FROM "PersonPhoto" WHERE "id" = ${photoId} AND "personId" = ${personId}`;
  const fullPath = resolveMediaPath(row.filePath);
  if (isWithinPersonPhotoRoot(fullPath)) {
    await fs.promises.rm(fullPath, { force: true }).catch(() => {});
  }
  return true;
}

/** 인물 병합 시 source 인물의 사진을 target으로 이관하고, 중복 sha256 파일 경로 목록을 반환한다 */
export async function mergePersonPhotosInTx(tx: Prisma.TransactionClient, sourceId: string, targetId: string): Promise<string[]> {
  const tables = await tx.$queryRaw<{ name: string }[]>`
    SELECT name FROM sqlite_master WHERE type='table' AND name = 'PersonPhoto'
  `;
  if (!tables.length) return [];

  const [sourcePhotos, targetPhotos] = await Promise.all([
    tx.$queryRaw<{ id: string; sha256: string; filePath: string }[]>`
      SELECT "id", "sha256", "filePath" FROM "PersonPhoto" WHERE "personId" = ${sourceId}
    `,
    tx.$queryRaw<{ sha256: string }[]>`
      SELECT "sha256" FROM "PersonPhoto" WHERE "personId" = ${targetId}
    `,
  ]);
  const targetHashes = new Set(targetPhotos.map(p => p.sha256));
  const duplicateFiles: string[] = [];

  for (const photo of sourcePhotos) {
    if (targetHashes.has(photo.sha256)) {
      await tx.$executeRaw`DELETE FROM "PersonPhoto" WHERE "id" = ${photo.id}`;
      duplicateFiles.push(photo.filePath);
    } else {
      await tx.$executeRaw`UPDATE "PersonPhoto" SET "personId" = ${targetId} WHERE "id" = ${photo.id}`;
      targetHashes.add(photo.sha256);
    }
  }
  return duplicateFiles;
}

/** 인물 삭제 전 연결된 사진 파일 경로를 수집한다 */
export async function collectPersonPhotoPaths(personId: string): Promise<string[]> {
  const tables = await prisma.$queryRaw<{ name: string }[]>`
    SELECT name FROM sqlite_master WHERE type='table' AND name = 'PersonPhoto'
  `;
  if (!tables.length) return [];
  const rows = await prisma.$queryRaw<{ filePath: string }[]>`
    SELECT "filePath" FROM "PersonPhoto" WHERE "personId" = ${personId}
  `;
  return rows.map(r => r.filePath);
}

export function deletePersonPhotoFiles(filePaths: readonly string[]) {
  for (const stored of filePaths) {
    const fullPath = resolveMediaPath(stored);
    if (isWithinPersonPhotoRoot(fullPath)) {
      try { fs.rmSync(fullPath, { force: true }); } catch {}
    }
  }
}
