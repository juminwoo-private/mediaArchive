import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { savedViews, saveView, updateView, removeView } from "@/lib/saved-views";
export async function PATCH(req: Request) {
  const user = await getSessionUser(); if (!user) return unauthorized();
  try {
    const body = await req.json();
    const views = await updateView(user.id, body.id, body.name, body.query);
    return views ? NextResponse.json({ views }) : NextResponse.json({ error: "수정할 스마트 재생목록을 찾을 수 없습니다" }, { status: 404 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "목록 수정 실패" }, { status: 400 }); }
}
export async function GET() { const user = await getSessionUser(); if (!user) return unauthorized(); return NextResponse.json({ views: await savedViews(user.id) }, { headers: { "Cache-Control": "private, no-store" } }); }
export async function POST(req: Request) { const user = await getSessionUser(); if (!user) return unauthorized(); try { const body = await req.json(); return NextResponse.json({ views: await saveView(user.id, body.name, body.query) }); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "목록 저장 실패" }, { status: 400 }); } }
export async function DELETE(req: Request) { const user = await getSessionUser(); if (!user) return unauthorized(); const body = await req.json().catch(() => null); if (typeof body?.name !== "string") return NextResponse.json({ error: "목록을 선택하세요" }, { status: 400 }); return NextResponse.json({ views: await removeView(user.id, body.name) }); }
