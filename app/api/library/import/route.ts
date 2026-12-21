import { observeWork } from "@/lib/background-work";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { importLocalFiles, reconnectLocalFile, reconnectLocalFiles, scanLocalFolder } from "@/lib/local-import";
import { countFillableMedia, fillImportedInfo } from "@/lib/import-info";
import { writeMissingInfoFiles } from "@/lib/media-info-file";
export async function GET(req: Request) {
  const user = await getSessionUser(); if (user?.role !== "ADMIN") return forbidden();
  const query = new URL(req.url).searchParams;
  // ?info=1: 정보가 비어 있어 파일 이름에서 채울 수 있는 가져온 영상 수 (설정 화면 "N개 정보 채우기" 버튼)
  if (query.get("info") === "1") return NextResponse.json({ fillable: await countFillableMedia(user) }, { headers: { "Cache-Control": "private, no-store" } });
  try { return NextResponse.json(await scanLocalFolder(query.get("path") || "", user)); }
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
    if (body.action === "fill-info") return NextResponse.json(await fillImportedInfo(user));
    if (body.action === "write-info-files") return NextResponse.json(await writeMissingInfoFiles(user));
    return NextResponse.json({ error: "알 수 없는 작업입니다" }, { status: 400 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "파일 등록 실패" }, { status: 400 }); }
}
