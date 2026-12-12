import fs from "fs";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { resolveDatabasePath } from "@/lib/media-files";
import { toLocalDateString } from "@/lib/local-date";
import { prisma } from "@/lib/prisma";
import { createLibraryBackup, listLibraryBackups } from "@/lib/library-backups";
import { fileResponseStream } from "@/lib/file-response-stream";

export const dynamic = "force-dynamic";

/**
 * DB 파일 백업 다운로드 (관리자 전용 — 계정 정보가 들어 있다).
 * 복원: 서버를 끈 뒤 받은 파일로 prisma/dev.db 를 교체한다.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 백업할 수 있습니다");
  if (!user?.secretMode && await prisma.media.count({ where: { isHidden: true } })) return forbidden("숨긴 영상 정보가 포함되어 있습니다. 시크릿 모드를 켠 뒤 DB를 백업해 주세요.");
  const dbPath = resolveDatabasePath();
  if (!dbPath || !fs.existsSync(dbPath)) {
    return NextResponse.json({ error: "DB 파일을 찾을 수 없습니다" }, { status: 404 });
  }
  const snapshot = await createLibraryBackup();
  return new NextResponse(fileResponseStream(snapshot.file, 0, snapshot.bytes - 1), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="media-archive-${toLocalDateString()}.db"`,
      "Content-Length": String(snapshot.bytes),
      "Cache-Control": "private, no-store",
    },
  });
}

export async function POST() {
  const user = await getSessionUser(); if (!isAdmin(user)) return forbidden("관리자만 백업할 수 있습니다");
  const backup = await createLibraryBackup();
  return NextResponse.json({ backup: { name: backup.name, bytes: backup.bytes, createdAt: backup.createdAt }, backups: listLibraryBackups(), includesMediaFiles: false });
}
