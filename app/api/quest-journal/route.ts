import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import type { QuestCounts } from "@/lib/quest-journal";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const scope = { userId: user.id, media: visibleMediaWhere(user) };
  const [completed, favorites] = await Promise.all([
    prisma.watchProgress.count({ where: { ...scope, completed: true } }),
    prisma.favorite.count({ where: scope }),
  ]);
  return NextResponse.json<QuestCounts>({ completed, favorites }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
