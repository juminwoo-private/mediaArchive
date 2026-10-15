import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { getYouTubeVideoId } from "@/lib/media-url";
import { DiscoveryError, discoveryConnectionStatus, enforceDiscoveryLimit, parseDiscoveryQuery, searchDiscovery } from "@/lib/discovery";
import { DiscoveryQuotaError } from "@/lib/discovery-quota";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!await getSessionUser()) return unauthorized();
  try {
    return NextResponse.json(await discoveryConnectionStatus(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "API 사용량을 조회하지 못했습니다." }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  try {
    const query = parseDiscoveryQuery(await req.json().catch(() => null));
    enforceDiscoveryLimit(user.id, "search");
    const result = await searchDiscovery(query, user.id);
    const saved = result.items.length ? await prisma.media.findMany({
      where: { AND: visibleMediaWhere(user), OR: result.items.map(video => ({ sourceUrl: { contains: video.id } })) },
      select: { id: true, sourceUrl: true },
    }) : [];
    const savedIds = new Map(saved.filter(media => media.sourceUrl).map(media => [getYouTubeVideoId(media.sourceUrl!), media.id]));
    return NextResponse.json({ ...result, items: result.items.map(video => ({ ...video, savedMediaId: savedIds.get(video.id) })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof DiscoveryError || error instanceof DiscoveryQuotaError ? error.message : "검색 결과를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요." },
      { status: error instanceof DiscoveryQuotaError ? 429 : error instanceof DiscoveryError ? error.status : 502 });
  }
}
