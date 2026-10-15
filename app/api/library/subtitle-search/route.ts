import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/api-auth";
import { searchSubtitles } from "@/lib/subtitle-search";
export async function GET(req: Request) {
  const user = await getSessionUser(); const params = new URL(req.url).searchParams;
  const page = Math.max(0, Math.min(10000, Number.parseInt(params.get("page") || "0", 10) || 0));
  try { return NextResponse.json(await searchSubtitles(params.get("q") || "", user, page), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "자막 검색에 실패했습니다" }, { status: 400 }); }
}
