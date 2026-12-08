import fs from "node:fs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { findSubtitleFiles } from "@/lib/media-files";
import { MAX_SUBTITLE_BYTES } from "@/lib/subtitle-import";

type MediaPath = { id: string; filePath: string };
type ImportedSubtitle = { number: number; vtt: string };
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS "ImportedSubtitle" (
  mediaId TEXT NOT NULL REFERENCES "Media"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  number INTEGER NOT NULL,
  vtt TEXT NOT NULL,
  PRIMARY KEY (mediaId, number)
)`;
const CREATE_TABLE_QUERY = Prisma.raw(CREATE_TABLE);
let ready: Promise<unknown> | undefined;

function legacyImported(media: MediaPath) {
  return findSubtitleFiles(media.filePath).flatMap(file => {
    const match = /^und-import([1-9]\d*)$/i.exec(file.lang);
    return match ? [{ ...file, number: Number(match[1]) }] : [];
  });
}

export async function archiveImportedSubtitles(media: MediaPath, tx: Prisma.TransactionClient) {
  const files = legacyImported(media);
  if (!files.length) return;
  await tx.$executeRaw(CREATE_TABLE_QUERY);
  for (const file of files) {
    if (fs.statSync(file.fullPath).size > MAX_SUBTITLE_BYTES) throw new Error("불러온 자막이 너무 커서 안전하게 옮길 수 없습니다.");
    const vtt = fs.readFileSync(file.fullPath, "utf8");
    await tx.$executeRaw`INSERT OR IGNORE INTO "ImportedSubtitle" (mediaId, number, vtt) VALUES (${media.id}, ${file.number}, ${vtt})`;
  }
}

export async function storeImportedSubtitle(media: MediaPath, vtt: string) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(CREATE_TABLE_QUERY);
    await archiveImportedSubtitles(media, tx);
    const [saved] = await tx.$queryRaw<{ number: number }[]>`
      INSERT INTO "ImportedSubtitle" (mediaId, number, vtt)
      SELECT ${media.id}, next, ${vtt}
      FROM (SELECT COALESCE(MAX(number), 0) + 1 AS next FROM "ImportedSubtitle" WHERE mediaId = ${media.id})
      WHERE next <= 1000
      RETURNING number
    `;
    if (!saved) throw new Error("불러온 자막이 너무 많습니다.");
    return saved.number;
  });
}

async function ensureImportedSubtitles() {
  ready ??= prisma.$executeRaw(CREATE_TABLE_QUERY).catch(error => { ready = undefined; throw error; });
  await ready;
}

export async function readImportedSubtitles(mediaId: string) {
  await ensureImportedSubtitles();
  return prisma.$queryRaw<ImportedSubtitle[]>`SELECT number, vtt FROM "ImportedSubtitle" WHERE mediaId = ${mediaId} ORDER BY number`;
}

export async function listImportedSubtitleNumbers(mediaId: string) {
  await ensureImportedSubtitles();
  const tracks = await prisma.$queryRaw<Pick<ImportedSubtitle, "number">[]>`SELECT number FROM "ImportedSubtitle" WHERE mediaId = ${mediaId} ORDER BY number`;
  return tracks.map(track => track.number);
}

export async function readImportedSubtitle(mediaId: string, number: number) {
  await ensureImportedSubtitles();
  const [track] = await prisma.$queryRaw<Pick<ImportedSubtitle, "vtt">[]>`SELECT vtt FROM "ImportedSubtitle" WHERE mediaId = ${mediaId} AND number = ${number}`;
  return track?.vtt;
}
