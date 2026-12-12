import { observeWork } from "@/lib/background-work";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { importLocalFiles, reconnectLocalFile, reconnectLocalFiles, scanLocalFolder } from "@/lib/local-import";
export async function GET(req: Request) {
  const user = await getSessionUser(); if (user?.role !== "ADMIN") return forbidden();
  try { return NextResponse.json(await scanLocalFolder(new URL(req.url).searchParams.get("path") || "", user)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "폴더를 읽지 못했습니다" }, { status: 400 }); }
}
export async function POST(req: Request) {
  const user = await getSessionUser(); if (user?.role !== "ADMIN") return forbidden();
  try {
    const body = await req.json();
    if (body.confirm !== true) return NextResponse.json({ error: "미리보기 후 확인이 필요합니다" }, { status: 400 });
    if (body.action === "reconnect") return NextResponse.json(await observeWork("reconnect:" + crypto.randomUUID(), "영상 다시 연결", () => reconnectLocalFile(body.id, body.path, user, body.previousPath)));
    if (body.action === "reconnect-many") return NextResponse.json(await observeWork("reconnect:" + crypto.randomUUID(), "영상 일괄 연결", () => reconnectLocalFiles(body.selections, user), result => result.errors.length > 0));
    if (body.action === "import") return NextResponse.json(await importLocalFiles(body.files, user));
    return NextResponse.json({ error: "알 수 없는 작업입니다" }, { status: 400 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "파일 등록 실패" }, { status: 400 }); }
}
