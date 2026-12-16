import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

let ready: Promise<unknown> | undefined;

export function ensureArtistFollowSchema() {
  return ready ??= prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS "ArtistFollow" (
      "userId" TEXT NOT NULL,
      "personId" TEXT NOT NULL,
      PRIMARY KEY ("userId", "personId"),
      FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `.catch(error => {
    ready = undefined;
    throw error;
  });
}

export async function isFollowingArtist(userId: string, personId: string) {
  await ensureArtistFollowSchema();
  const rows = await prisma.$queryRaw<{ personId: string }[]>`
    SELECT "personId" FROM "ArtistFollow" WHERE "userId" = ${userId} AND "personId" = ${personId}
  `;
  return rows.length > 0;
}

export async function setArtistFollow(userId: string, personId: string, following: boolean) {
  await ensureArtistFollowSchema();
  if (following) {
    const inserted = await prisma.$executeRaw`
      INSERT INTO "ArtistFollow" ("userId", "personId")
      SELECT ${userId}, "id" FROM "Person" WHERE "id" = ${personId}
      ON CONFLICT ("userId", "personId") DO NOTHING
    `;
    return inserted > 0 || await isFollowingArtist(userId, personId);
  }
  await prisma.$executeRaw`DELETE FROM "ArtistFollow" WHERE "userId" = ${userId} AND "personId" = ${personId}`;
  return true;
}

export async function followedArtistIds(userId: string) {
  await ensureArtistFollowSchema();
  const follows = await prisma.$queryRaw<{ personId: string }[]>`
    SELECT "personId" FROM "ArtistFollow" WHERE "userId" = ${userId}
  `;
  return follows.map(follow => follow.personId);
}

export async function newFollowedStages(user: SessionUser, since: Date) {
  const ids = await followedArtistIds(user.id);
  if (!ids.length) return [];
  const where = { type: "VIDEO", createdAt: { gt: since }, AND: visibleMediaWhere(user) };
  return prisma.person.findMany({
    where: { id: { in: ids }, medias: { some: where } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true, name: true,
      _count: { select: { medias: { where } } },
      medias: {
        where,
        take: 3,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: { id: true, title: true, thumbnailPath: true },
      },
    },
  });
}
