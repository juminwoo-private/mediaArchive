import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { setSecretMode } from "@/lib/session";

export async function POST(req: Request) {
  try {
    if (!await getSessionUser()) return unauthorized();
    const body = await req.json().catch(() => null);
    if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "모드 설정을 확인해 주세요" }, { status: 400 });
    await setSecretMode(body.enabled);
    return NextResponse.json({ secretMode: body.enabled }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "시크릿 모드를 변경하지 못했습니다. 서버를 다시 시작한 뒤 시도해 주세요." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
