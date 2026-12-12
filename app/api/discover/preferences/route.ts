import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { saveHomePreferences } from "@/lib/home-preferences-store";

export async function PUT(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return NextResponse.json({ error: "홈 화면 설정을 읽지 못했습니다." }, { status: 400 });
  }
  const preferences = await saveHomePreferences(user.id, input);
  return NextResponse.json({ preferences });
}
