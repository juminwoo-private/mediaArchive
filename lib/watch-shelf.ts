import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

let ready: Promise<void> | undefined;

export function ensureWatchShelfSchema() {
  return ready ??= (async () => {
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "ContinueDismissal" (
      "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "mediaId" TEXT NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "dismissedAt" BIGINT NOT NULL,
      "token" TEXT NOT NULL,
      PRIMARY KEY ("userId", "mediaId")
    )`;
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "WatchLater" (
      "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "mediaId" TEXT NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "savedAt" BIGINT NOT NULL,
      PRIMARY KEY ("userId", "mediaId")
    )`;
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "WatchShelfPreference" (
      "userId" TEXT NOT NULL PRIMARY KEY REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "removeOnCompletion" BOOLEAN NOT NULL
    )`;
  })().catch(error => { ready = undefined; throw error; });
}

export async function hideContinueItem(userId: string, mediaId: string) {
  await ensureWatchShelfSchema();
  const token = crypto.randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "ContinueDismissal" ("userId", "mediaId", "dismissedAt", "token")
    VALUES (${userId}, ${mediaId}, ${Date.now()}, ${token})
    ON CONFLICT ("userId", "mediaId")
    DO UPDATE SET "dismissedAt" = excluded."dismissedAt", "token" = excluded."token"
  `;
  return token;
}

export async function restoreContinueItem(userId: string, mediaId: string, token: string) {
  await ensureWatchShelfSchema();
  await prisma.$executeRaw`
    DELETE FROM "ContinueDismissal" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId} AND "token" = ${token}
  `;
}

export async function clearContinueDismissal(db: Prisma.TransactionClient, userId: string, mediaId: string, startedAt: number) {
  await db.$executeRaw`
    DELETE FROM "ContinueDismissal" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId} AND "dismissedAt" < ${startedAt}
  `;
}

export async function getContinueDismissals(userId: string) {
  await ensureWatchShelfSchema();
  const rows = await prisma.$queryRaw<{ mediaId: string }[]>`
    SELECT "mediaId" FROM "ContinueDismissal" WHERE "userId" = ${userId}
  `;
  return rows.map(row => row.mediaId);
}

export async function getWatchLaterIds(userId: string, mediaIds?: string[]) {
  if (mediaIds?.length === 0) return [];
  await ensureWatchShelfSchema();
  const rows = await prisma.$queryRaw<{ mediaId: string }[]>`
    SELECT "mediaId" FROM "WatchLater" WHERE "userId" = ${userId}
    ${mediaIds ? Prisma.sql`AND "mediaId" IN (${Prisma.join(mediaIds)})` : Prisma.empty}
    ORDER BY "savedAt" DESC, "mediaId" ASC
  `;
  return rows.map(row => row.mediaId);
}

export async function getVisibleWatchLaterIds(user: SessionUser) {
  const savedIds = await getWatchLaterIds(user.id);
  if (!savedIds.length) return [];
  const rows = await prisma.media.findMany({
    where: { id: { in: savedIds }, AND: visibleMediaWhere(user) },
    select: { id: true },
  });
  const visible = new Set(rows.map(row => row.id));
  return savedIds.filter(id => visible.has(id));
}

export async function setWatchLater(userId: string, mediaId: string, saved: boolean) {
  await ensureWatchShelfSchema();
  if (saved) {
    await prisma.$executeRaw`
      INSERT INTO "WatchLater" ("userId", "mediaId", "savedAt") VALUES (${userId}, ${mediaId}, ${Date.now()})
      ON CONFLICT ("userId", "mediaId") DO NOTHING
    `;
  } else {
    await prisma.$executeRaw`DELETE FROM "WatchLater" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId}`;
  }
}

export async function getWatchLaterAutoRemove(userId: string) {
  await ensureWatchShelfSchema();
  const rows = await prisma.$queryRaw<{ removeOnCompletion: boolean }[]>`
    SELECT "removeOnCompletion" FROM "WatchShelfPreference" WHERE "userId" = ${userId}
  `;
  return Boolean(rows[0]?.removeOnCompletion);
}

export async function setWatchLaterAutoRemove(userId: string, enabled: boolean) {
  await ensureWatchShelfSchema();
  await prisma.$executeRaw`
    INSERT INTO "WatchShelfPreference" ("userId", "removeOnCompletion") VALUES (${userId}, ${Number(enabled)})
    ON CONFLICT ("userId") DO UPDATE SET "removeOnCompletion" = excluded."removeOnCompletion"
  `;
}

export async function removeCompletedFromWatchLater(db: Prisma.TransactionClient, userId: string, mediaId: string) {
  await db.$executeRaw`
    DELETE FROM "WatchLater" WHERE "userId" = ${userId} AND "mediaId" = ${mediaId}
    AND EXISTS (SELECT 1 FROM "WatchShelfPreference" WHERE "userId" = ${userId} AND "removeOnCompletion" = 1)
  `;
}

