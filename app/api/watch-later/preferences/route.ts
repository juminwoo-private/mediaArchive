import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { setWatchLaterAutoRemove } from "@/lib/watch-shelf";

export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await req.json().catch(() => null);
  if (typeof body?.removeOnCompletion !== "boolean") {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  await setWatchLaterAutoRemove(user.id, body.removeOnCompletion);
  return NextResponse.json({ ok: true });
}
