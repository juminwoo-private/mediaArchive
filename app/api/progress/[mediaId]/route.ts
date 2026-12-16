import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized, type SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { clearContinueDismissal, ensureWatchShelfSchema, removeCompletedFromWatchLater } from "@/lib/watch-shelf";
import { rememberChange } from "@/lib/action-undo";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ mediaId: string }> };

// 끝까지 거의 다 봤으면(95% 이상 또는 남은 시간 20초 이하) 다 본 영상으로 처리해 이어보기 목록에서 뺀다
const COMPLETE_RATIO = 0.95;
const COMPLETE_TAIL_SEC = 20;

const findVisibleMedia = (user: SessionUser, mediaId: string) =>
  prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(user) }, select: { durationSec: true } });

const mediaNotFound = () => NextResponse.json({ error: "영상을 찾을 수 없습니다" }, { status: 404 });

/** 재생 위치 저장. 페이지를 떠날 때 sendBeacon(text/plain)으로도 호출되므로 본문을 직접 파싱한다 */
export async function POST(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { mediaId } = await params;
  if (!await findVisibleMedia(user, mediaId)) return mediaNotFound();

  let body: { position?: unknown; duration?: unknown; startedAt?: unknown };
  try {
    body = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  const position = Number(body?.position);
  const duration = Number(body?.duration);
  if (!Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0) {
    return NextResponse.json({ error: "잘못된 재생 위치입니다" }, { status: 400 });
  }

  const completed = position >= duration * COMPLETE_RATIO || duration - position <= COMPLETE_TAIL_SEC;
  const startedAt = typeof body.startedAt === "number" && Number.isSafeInteger(body.startedAt) && body.startedAt > 0
    ? Math.min(Date.now(), body.startedAt) : null;
  try {
    await ensureWatchShelfSchema();
    await prisma.$transaction(async db => {
      const where = { userId_mediaId: { userId: user.id, mediaId } };
      const previous = completed && startedAt !== null
        ? await db.watchProgress.findUnique({ where, select: { completed: true } }) : null;
      await db.watchProgress.upsert({
        where,
        create: { userId: user.id, mediaId, position, duration, completed },
        update: { position, duration, completed },
      });
      if (startedAt !== null) {
        await clearContinueDismissal(db, user.id, mediaId, startedAt);
        if (completed && !previous?.completed) await removeCompletedFromWatchLater(db, user.id, mediaId);
      }
    });
  } catch {
    return mediaNotFound();
  }
  return NextResponse.json({ ok: true, completed });
}

/** 다 본 영상으로 직접 표시 (안 본 영상으로 되돌리기는 DELETE) */
export async function PUT(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { mediaId } = await params;
  const media = await findVisibleMedia(user, mediaId);
  if (!media) return mediaNotFound();

  const duration = media.durationSec ?? 0;
  const where = { userId_mediaId: { userId: user.id, mediaId } };
  const { previous, version } = await prisma.$transaction(async tx => {
    const previous = await tx.watchProgress.findUnique({ where });
    const updated = await tx.watchProgress.upsert({
      where,
      create: { userId: user.id, mediaId, position: duration, duration, completed: true },
      update: { completed: true },
    });
    return { previous, version: updated.updatedAt };
  });
  return NextResponse.json({ ok: true, completed: true, undo: rememberChange(user.id, { kind: "progress", mediaId, previous, version }) });
}

/** 안 본 영상으로 되돌리기 */
export async function DELETE(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { mediaId } = await params;
  if (!await findVisibleMedia(user, mediaId)) return mediaNotFound();
  const where = { userId_mediaId: { userId: user.id, mediaId } };
  const previous = await prisma.$transaction(async tx => {
    const current = await tx.watchProgress.findUnique({ where });
    if (current) await tx.watchProgress.delete({ where });
    return current;
  });
  return NextResponse.json({ ok: true, undo: previous && rememberChange(user.id, { kind: "progress", mediaId, previous, version: null }) });
}
