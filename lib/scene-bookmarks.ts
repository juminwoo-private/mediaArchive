import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

let schema: Promise<void> | undefined;

function ensureSceneBookmarkSchema() {
  return schema ??= (async () => {
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "SceneBookmark" (
      "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "mediaId" TEXT NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "timeSec" REAL NOT NULL,
      "savedAt" BIGINT NOT NULL,
      "active" BOOLEAN NOT NULL DEFAULT true,
      PRIMARY KEY ("userId", "mediaId", "timeSec")
    )`;
    await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "SceneBookmark_userId_active_savedAt_idx"
      ON "SceneBookmark" ("userId", "active", "savedAt")`;
  })().catch(error => { schema = undefined; throw error; });
}

export async function findBookmarkMedia(user: SessionUser, mediaId: string) {
  return prisma.media.findFirst({
    where: { id: mediaId, type: "VIDEO", AND: visibleMediaWhere(user) },
    select: { id: true, filePath: true },
  });
}

export async function getBookmarkTimes(userId: string, mediaId: string) {
  await ensureSceneBookmarkSchema();
  const rows = await prisma.$queryRaw<{ timeSec: number }[]>`
    SELECT "timeSec" FROM "SceneBookmark" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId}
      AND "active" = true ORDER BY "timeSec"
  `;
  return rows.map(row => row.timeSec);
}

export async function hasSceneBookmark(userId: string, mediaId: string, timeSec: number) {
  await ensureSceneBookmarkSchema();
  const rows = await prisma.$queryRaw<{ found: number }[]>`
    SELECT 1 AS "found" FROM "SceneBookmark" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId}
      AND "timeSec" = ${timeSec} AND "active" = true
  `;
  return rows.length > 0;
}

export async function writeSceneBookmark(userId: string, mediaId: string, timeSec: number, saved: boolean) {
  await ensureSceneBookmarkSchema();
  // Keep a tombstone so legacy browser data cannot re-add an explicitly removed scene.
  await prisma.$executeRaw`
    INSERT INTO "SceneBookmark" ("userId", "mediaId", "timeSec", "savedAt", "active")
    VALUES (${userId}, ${mediaId}, ${timeSec}, ${Date.now()}, ${saved})
    ON CONFLICT ("userId", "mediaId", "timeSec")
    DO UPDATE SET "savedAt" = excluded."savedAt", "active" = excluded."active"
    WHERE "SceneBookmark"."active" != excluded."active"
  `;
}

export async function importSceneBookmarks(user: SessionUser, items: { mediaId: string; times: number[] }[]) {
  const media = await prisma.media.findMany({
    where: { id: { in: items.map(item => item.mediaId) }, type: "VIDEO", AND: visibleMediaWhere(user) },
    select: { id: true },
  });
  const visible = new Set(media.map(item => item.id));
  const accepted = items.filter(item => visible.has(item.mediaId));
  await ensureSceneBookmarkSchema();
  for (const { mediaId, times } of accepted) {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "SceneBookmark" ("userId", "mediaId", "timeSec", "savedAt", "active")
      VALUES ${Prisma.join(times.map(time => Prisma.sql`(${user.id}, ${mediaId}, ${time}, ${Date.now()}, true)`))}
      ON CONFLICT ("userId", "mediaId", "timeSec") DO NOTHING
    `);
  }
  return accepted.map(item => item.mediaId);
}

export async function listSceneBookmarks(user: SessionUser) {
  await ensureSceneBookmarkSchema();
  const rows = await prisma.$queryRaw<{ mediaId: string; timeSec: number }[]>`
    SELECT "mediaId", "timeSec" FROM "SceneBookmark" WHERE "userId" = ${user.id} AND "active" = true
    ORDER BY "savedAt" DESC, "mediaId" ASC, "timeSec" ASC
  `;
  if (!rows.length) return [];
  const media = await prisma.media.findMany({
    where: { id: { in: [...new Set(rows.map(row => row.mediaId))] }, type: "VIDEO", AND: visibleMediaWhere(user) },
    select: {
      id: true, title: true, filePath: true, sourceUrl: true, thumbnailPath: true, durationSec: true,
      person: { select: { id: true, name: true } },
    },
  });
  const byId = new Map(media.map(item => [item.id, item]));
  return rows.flatMap(row => {
    const item = byId.get(row.mediaId);
    return item ? [{ ...row, media: item }] : [];
  });
}
