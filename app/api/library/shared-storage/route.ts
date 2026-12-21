import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { sharesStorage } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

/** 다른 PC의 서버와 저장 폴더를 같이 쓰는지. 영구 삭제·링크로 바꾸기 확인 창이 "파일은 남깁니다"로 안내할 때 쓴다 */
export async function GET() {
  if (!await getSessionUser()) return unauthorized();
  return NextResponse.json({ shared: await sharesStorage() }, { headers: { "Cache-Control": "private, no-store" } });
}
