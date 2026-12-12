import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin, unauthorized } from "@/lib/api-auth";
import { getChapterBackfillStatus, startChapterBackfill } from "@/lib/chapter-backfill";

export const dynamic = "force-dynamic";

/** 챕터 가져오기 진행 상황 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (!isAdmin(user)) return forbidden("관리자만 챕터 가져오기를 조회할 수 있습니다");
  return NextResponse.json(getChapterBackfillStatus());
}

/** 챕터가 없는 기존 영상의 챕터를 원본 주소에서 가져오기 시작 (영상은 다시 받지 않음) */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (!isAdmin(user)) return forbidden("관리자만 챕터 가져오기를 실행할 수 있습니다");
  await startChapterBackfill(user);
  return NextResponse.json(getChapterBackfillStatus());
}
