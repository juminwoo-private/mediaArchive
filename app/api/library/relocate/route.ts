import path from "node:path";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { relocateMediaPaths } from "@/lib/media-relocate";

export const dynamic = "force-dynamic";

/** 이전 저장 경로의 영상 경로를 새 경로로 바꾼다 { from, to, apply } — apply가 false면 바꿀 개수만 알려 준다 */
export async function POST(req: Request) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 영상 경로를 바꿀 수 있습니다");
  const { from, to, apply } = await req.json().catch(() => ({})) as { from?: unknown; to?: unknown; apply?: unknown };
  if (typeof from !== "string" || typeof to !== "string" || !path.isAbsolute(from.trim()) || !path.isAbsolute(to.trim()) || from.trim().toLowerCase() === to.trim().toLowerCase()) {
    return NextResponse.json({ error: "서로 다른 두 폴더의 절대 경로가 필요합니다" }, { status: 400 });
  }
  return NextResponse.json(await relocateMediaPaths(from, to, apply === true));
}
