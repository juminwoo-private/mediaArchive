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

const FOLLOW_META_PREFIX = "ARTIST_FOLLOW_META:";
const followMetaKey = (userId: string) => `${FOLLOW_META_PREFIX}${userId}`;

export async function getArtistFollowMeta(userId: string): Promise<Record<string, string>> {
  const row = await prisma.settings.findUnique({ where: { key: followMetaKey(userId) }, select: { value: true } });
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && Number.isFinite(Date.parse(v))) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

async function saveArtistFollowMeta(userId: string, meta: Record<string, string>) {
  const key = followMetaKey(userId);
  const value = JSON.stringify(meta);
  await prisma.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function ensureArtistFollowMetaBaseline(
  userId: string,
  personIds: readonly string[],
  baselineIso = new Date().toISOString(),
): Promise<Record<string, string>> {
  const meta = await getArtistFollowMeta(userId);
  let changed = false;
  for (const id of personIds) {
    if (!meta[id]) {
      meta[id] = baselineIso;
      changed = true;
    }
  }
  if (changed) {
    await saveArtistFollowMeta(userId, meta).catch(() => {});
  }
  return meta;
}

export async function setArtistFollow(userId: string, personId: string, following: boolean) {
  await ensureArtistFollowSchema();
  if (following) {
    const inserted = await prisma.$executeRaw`
      INSERT INTO "ArtistFollow" ("userId", "personId")
      SELECT ${userId}, "id" FROM "Person" WHERE "id" = ${personId}
      ON CONFLICT ("userId", "personId") DO NOTHING
    `;
    const ok = inserted > 0 || await isFollowingArtist(userId, personId);
    if (ok) {
      try {
        const meta = await getArtistFollowMeta(userId);
        if (!meta[personId]) {
          meta[personId] = new Date().toISOString();
          await saveArtistFollowMeta(userId, meta);
        }
      } catch { /* ignore meta persistence error */ }
    }
    return ok;
  }
  await prisma.$executeRaw`DELETE FROM "ArtistFollow" WHERE "userId" = ${userId} AND "personId" = ${personId}`;
  try {
    const meta = await getArtistFollowMeta(userId);
    if (Object.hasOwn(meta, personId)) {
      delete meta[personId];
      await saveArtistFollowMeta(userId, meta);
    }
  } catch { /* ignore meta persistence error */ }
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
