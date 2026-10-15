import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { DiscoveryError, enforceDiscoveryLimit, summarizeDiscovery } from "@/lib/discovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  try {
    const body = await req.json().catch(() => null);
    if (typeof body?.searchId !== "string" || body.searchId.length > 64 || typeof body?.videoId !== "string" || !/^[\w-]{11}$/.test(body.videoId)) {
      throw new DiscoveryError("요약할 영상을 확인해 주세요.");
    }
    enforceDiscoveryLimit(user.id, "summary");
    const summary = await summarizeDiscovery(body.searchId, body.videoId, user.id);
    return NextResponse.json({ summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof DiscoveryError ? error.message : "요약을 생성하지 못했습니다." },
      { status: error instanceof DiscoveryError ? error.status : 502 });
  }
}
