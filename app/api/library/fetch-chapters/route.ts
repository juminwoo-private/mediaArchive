import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { getChapterBackfillStatus, startChapterBackfill } from "@/lib/chapter-backfill";

export const dynamic = "force-dynamic";

/** 챕터 가져오기 진행 상황 */
export async function GET() {
  if (!(await getSessionUser())) return unauthorized();
  return NextResponse.json(getChapterBackfillStatus());
}

/** 챕터가 없는 기존 영상의 챕터를 원본 주소에서 가져오기 시작 (영상은 다시 받지 않음) */
export async function POST() {
  if (!(await getSessionUser())) return unauthorized();
  await startChapterBackfill();
  return NextResponse.json(getChapterBackfillStatus());
}
