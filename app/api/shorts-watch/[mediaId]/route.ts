import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { dayKey, ensureActivitySchema } from "@/lib/user-activity";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ mediaId: string }> };

// 한 번에 이보다 길게 보낼 수 없다 (쇼츠는 하이라이트 15초씩이라 넉넉한 상한)
const MAX_SEC = 3600;

/** 쇼츠로 본 시간(초)을 오늘 날짜에 더한다. 화면을 떠날 때 keepalive로 호출되므로 본문을 직접 파싱한다 */
export async function POST(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { mediaId } = await params;
  if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(user) }, select: { id: true } })) {
    return NextResponse.json({ error: "영상을 찾을 수 없습니다" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  const sec = Math.round(Number((body as { sec?: unknown }).sec));
  if (!Number.isFinite(sec) || sec <= 0 || sec > MAX_SEC) {
    return NextResponse.json({ error: "잘못된 시청 시간입니다" }, { status: 400 });
  }

  await ensureActivitySchema();
  const day = dayKey(new Date());
  await prisma.shortsWatch.upsert({
    where: { userId_mediaId_day: { userId: user.id, mediaId, day } },
    create: { userId: user.id, mediaId, day, sec },
    update: { sec: { increment: sec } },
  });
  return NextResponse.json({ ok: true });
}
