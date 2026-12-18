import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { removePushSubscription, upsertPushSubscription } from "@/lib/web-push";

export async function PUT(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
    deviceLabel?: unknown;
  } | null;

  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
  const auth = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";
  const deviceLabel = typeof body?.deviceLabel === "string" ? body.deviceLabel : undefined;

  const saved = await upsertPushSubscription(user.id, { endpoint, p256dh, auth, deviceLabel });
  if (!saved) {
    return NextResponse.json({ error: "유효하지 않은 푸시 구독 정보입니다." }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    device: { id: saved.id, deviceLabel: saved.deviceLabel, createdAt: saved.createdAt },
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null) as { endpoint?: unknown; all?: unknown } | null;
  if (body?.all === true) {
    const removed = await removePushSubscription(user.id, null);
    return NextResponse.json({ ok: true, removed }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  if (!endpoint) {
    return NextResponse.json({ error: "해제할 기기 구독 정보가 필요합니다." }, { status: 400 });
  }
  const removed = await removePushSubscription(user.id, endpoint);
  return NextResponse.json({ ok: true, removed }, { headers: { "Cache-Control": "private, no-store" } });
}
