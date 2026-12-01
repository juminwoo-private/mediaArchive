import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/api-auth";
import { loadPlayQueueWindow, searchParamsFromQueryString } from "@/lib/play-queue";

export const dynamic = "force-dynamic";

/** 큰 보관함·재생목록에서 81개 대기열 경계를 넘어가면 다음·이전 또는 처음·끝 구간을 이어서 내려준다. */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    const { searchParams } = new URL(req.url);
    const listQuery = searchParams.get("listQuery") ?? "";
    const currentId = searchParams.get("id")?.trim() || undefined;
    const rawEdge = searchParams.get("edge");
    const edge = rawEdge === "start" || rawEdge === "end" ? rawEdge : undefined;

    const loaded = await loadPlayQueueWindow({
      currentId,
      edge,
      query: searchParamsFromQueryString(listQuery),
      user,
    });

    return NextResponse.json(loaded.queue, {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (error: unknown) {
    console.error("[api/play-queue GET]", error);
    return NextResponse.json({ error: "재생 대기열을 불러오지 못했습니다." }, { status: 500 });
  }
}
