import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { queueRestore, stageRestoreStream } from "@/scripts/restore-library.cjs";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const user = await getSessionUser(); if (user?.role !== "ADMIN") return forbidden("관리자만 복원할 수 있습니다");
  try {
    const contentType = req.headers.get("content-type")?.split(";")[0].trim();
    if (contentType === "application/octet-stream") return NextResponse.json(await stageRestoreStream(req.body));
    if (contentType === "multipart/form-data") {
      const file = (await req.formData()).get("file");
      if (!(file instanceof File)) return NextResponse.json({ error: "SQLite DB 백업 파일을 선택하세요" }, { status: 400 });
      return NextResponse.json(await stageRestoreStream(file.stream()));
    }
    const body = await req.json();
    if (body.confirm !== "RESTORE_ON_RESTART") return NextResponse.json({ error: "복원 확인이 필요합니다" }, { status: 400 });
    if (await prisma.downloadJob.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } })) return NextResponse.json({ error: "다운로드를 완료하거나 취소한 뒤 복원하세요" }, { status: 409 });
    return NextResponse.json(await queueRestore(body.id));
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "복원 파일을 처리하지 못했습니다" }, { status: 400 }); }
}
