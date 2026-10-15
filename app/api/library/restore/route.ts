import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { queueRestore, stageRestore } from "@/scripts/restore-library.cjs";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const user = await getSessionUser(); if (user?.role !== "ADMIN") return forbidden("관리자만 복원할 수 있습니다");
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const file = (await req.formData()).get("file");
      if (!(file instanceof File) || file.size > 256 * 1024 ** 2) return NextResponse.json({ error: "256MB 이하의 DB 백업 파일을 선택하세요" }, { status: 400 });
      return NextResponse.json(await stageRestore(Buffer.from(await file.arrayBuffer())));
    }
    const body = await req.json();
    if (body.confirm !== "RESTORE_ON_RESTART") return NextResponse.json({ error: "복원 확인이 필요합니다" }, { status: 400 });
    if (await prisma.downloadJob.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } })) return NextResponse.json({ error: "다운로드를 완료하거나 취소한 뒤 복원하세요" }, { status: 409 });
    return NextResponse.json(await queueRestore(body.id));
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "복원 파일을 처리하지 못했습니다" }, { status: 400 }); }
}
