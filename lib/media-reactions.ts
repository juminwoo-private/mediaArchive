import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { REACTION_OPTIONS, type ReactionBucket, type ReactionEmoji } from "@/lib/media-reactions-shared";

export { REACTION_OPTIONS, type ReactionBucket, type ReactionEmoji };

const ALLOWED_EMOJIS = new Set<string>(REACTION_OPTIONS.map(item => item.emoji));

let ready: Promise<void> | undefined;

export function ensureReactionSchema(): Promise<void> {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "MediaReaction" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "mediaId" TEXT NOT NULL,
      "timeSec" INTEGER NOT NULL,
      "emoji" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "MediaReaction_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "MediaReaction_mediaId_timeSec_idx" ON "MediaReaction"("mediaId", "timeSec")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "MediaReaction_mediaId_timeSec_emoji_idx" ON "MediaReaction"("mediaId", "timeSec", "emoji")`);
  })().catch(error => {
    ready = undefined;
    throw error;
  });
  return ready;
}

export function normalizeReactionEmoji(value: unknown): ReactionEmoji | null {
  return typeof value === "string" && ALLOWED_EMOJIS.has(value) ? (value as ReactionEmoji) : null;
}

export function normalizeReactionTime(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(86_400, Math.floor(value));
}

export async function getMediaReactions(mediaId: string): Promise<{ reactions: ReactionBucket[]; total: number }> {
  await ensureReactionSchema();
  const rows = await prisma.$queryRaw<{ timeSec: number; emoji: string; count: number | bigint }[]>`
    SELECT "timeSec", "emoji", COUNT(*) AS "count"
    FROM "MediaReaction"
    WHERE "mediaId" = ${mediaId}
    GROUP BY "timeSec", "emoji"
    ORDER BY "timeSec" ASC
  `;
  const reactions: ReactionBucket[] = [];
  let total = 0;
  for (const row of rows) {
    const emoji = normalizeReactionEmoji(row.emoji);
    if (!emoji) continue;
    const count = Number(row.count);
    total += count;
    reactions.push({ timeSec: Number(row.timeSec), emoji, count });
  }
  return { reactions, total };
}

export async function addMediaReaction(mediaId: string, timeSec: number, emoji: ReactionEmoji) {
  await ensureReactionSchema();
  const id = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "MediaReaction" ("id", "mediaId", "timeSec", "emoji")
    VALUES (${id}, ${mediaId}, ${timeSec}, ${emoji})
  `;
  return getMediaReactions(mediaId);
}
