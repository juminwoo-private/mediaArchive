import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { savedViews, saveView, removeView } from "@/lib/saved-views";
export async function GET() { const user = await getSessionUser(); if (!user) return unauthorized(); return NextResponse.json({ views: await savedViews(user.id) }, { headers: { "Cache-Control": "private, no-store" } }); }
export async function POST(req: Request) { const user = await getSessionUser(); if (!user) return unauthorized(); try { const body = await req.json(); return NextResponse.json({ views: await saveView(user.id, body.name, body.query) }); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "목록 저장 실패" }, { status: 400 }); } }
export async function DELETE(req: Request) { const user = await getSessionUser(); if (!user) return unauthorized(); const body = await req.json().catch(() => null); if (typeof body?.name !== "string") return NextResponse.json({ error: "목록을 선택하세요" }, { status: 400 }); return NextResponse.json({ views: await removeView(user.id, body.name) }); }
