import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { addMediaReaction, getMediaReactions, normalizeReactionEmoji, normalizeReactionTime } from "@/lib/media-reactions";

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
const MAX_RATE_ENTRIES = 1000;
const attempts = new Map<string, { count: number; resetAt: number }>();

function rateLimitKey(request: NextRequest, userId?: string | null) {
  if (userId) return `user:${userId}`;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return `ip:${forwarded || "local"}`;
}

function allowReaction(key: string) {
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.delete(key);
    attempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    if (attempts.size > MAX_RATE_ENTRIES) {
      for (const [k, v] of attempts) if (v.resetAt <= now) attempts.delete(k);
      while (attempts.size > MAX_RATE_ENTRIES) {
        const oldest = attempts.keys().next().value;
        if (oldest === undefined) break;
        attempts.delete(oldest);
      }
    }
    return true;
  }
  if (current.count >= RATE_LIMIT) return false;
  current.count += 1;
  return true;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(user) },
    select: { id: true },
  });
  if (!media) return NextResponse.json({ error: "영상을 찾을 수 없습니다." }, { status: 404 });

  const data = await getMediaReactions(id);
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!allowReaction(rateLimitKey(request, user?.id))) {
    return NextResponse.json({ error: "잠시 후 다시 스탬프를 찍어 주세요." }, { status: 429 });
  }

  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(user) },
    select: { id: true, durationSec: true },
  });
  if (!media) return NextResponse.json({ error: "영상을 찾을 수 없습니다." }, { status: 404 });

  const body = await request.json().catch(() => null);
  const emoji = normalizeReactionEmoji(body?.emoji);
  const rawTime = normalizeReactionTime(body?.timeSec);
  if (!emoji || rawTime === null) {
    return NextResponse.json({ error: "올바른 리액션과 시각이 필요합니다." }, { status: 400 });
  }
  const timeSec = media.durationSec && media.durationSec > 0
    ? Math.min(Math.floor(media.durationSec), rawTime)
    : rawTime;

  const data = await addMediaReaction(id, timeSec, emoji);
  return NextResponse.json({ ok: true, ...data }, { status: 201 });
}
