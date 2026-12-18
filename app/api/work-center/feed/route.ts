import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { getWorkCenterFeed, markWorkCenterFeedRead } from "@/lib/work-center-feed";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const feed = await getWorkCenterFeed(user);
  return NextResponse.json(feed, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await request.json().catch(() => null) as { ids?: unknown; all?: unknown } | null;
  let targetIds: string[] = [];
  if (body?.all === true) {
    const feed = await getWorkCenterFeed(user);
    targetIds = feed.items.map(item => item.id);
  } else if (Array.isArray(body?.ids)) {
    targetIds = body.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  } else {
    return NextResponse.json({ error: "읽음 처리할 알림이 지정되지 않았습니다." }, { status: 400 });
  }
  await markWorkCenterFeedRead(user.id, targetIds);
  const nextFeed = await getWorkCenterFeed(user);
  return NextResponse.json(
    { ok: true, unreadCount: nextFeed.unreadCount, items: nextFeed.items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
