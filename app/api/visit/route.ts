import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { dayKey, ensureActivitySchema } from "@/lib/user-activity";

export const dynamic = "force-dynamic";

/**
 * 앱을 열 때마다 호출: 오늘을 방문한 날로 기록하고, 마지막 방문 시각을 지금으로 바꾼다.
 * 바꾸기 전 시각(newSince)을 돌려주어 그 뒤에 추가된 영상을 NEW로 표시하게 한다 (첫 방문이면 null).
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  await ensureActivitySchema();

  const now = new Date();
  const day = dayKey(now);
  try {
    const [before] = await prisma.$transaction([
      prisma.lastVisit.findUnique({ where: { userId: user.id }, select: { at: true } }),
      prisma.lastVisit.upsert({ where: { userId: user.id }, create: { userId: user.id, at: now }, update: { at: now } }),
      prisma.visitDay.upsert({
        where: { userId_day: { userId: user.id, day } },
        create: { userId: user.id, day },
        update: {},
      }),
    ]);
    return NextResponse.json({ newSince: before?.at.getTime() ?? null });
  } catch {
    // 삭제된 계정의 오래된 로그인 쿠키 등
    return NextResponse.json({ error: "사용자를 찾을 수 없습니다" }, { status: 404 });
  }
}
