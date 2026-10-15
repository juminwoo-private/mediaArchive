import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { dataDirectory, databasePath, mediaDirectory, backupDirectory } from "@/lib/runtime-paths";
import { serverLeaseInfo } from "@/lib/server-runtime";
import { backgroundWorkStatus } from "@/lib/background-work";
import { listLibraryBackups } from "@/lib/library-backups";

export const dynamic = "force-dynamic";
export async function GET() {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 서버 상태를 확인할 수 있습니다");
  const db = databasePath();
  const whisper = process.env.WHISPER_DIR;
  const queue = await prisma.downloadJob.groupBy({ by: ["status"], _count: true });
  return NextResponse.json({
    root: process.cwd(), dataDirectory: dataDirectory(), databasePath: db,
    mediaDirectory: mediaDirectory(), backupDirectory: backupDirectory(),
    databaseExists: Boolean(db && fs.existsSync(db)), port: process.env.PORT || "3000",
    server: await serverLeaseInfo(), queue, work: backgroundWorkStatus(), backups: listLibraryBackups().slice(0, 10),
    tools: {
      whisper: Boolean(whisper && fs.existsSync(path.join(whisper, "bin/Release/whisper-cli.exe")) && fs.existsSync(path.join(whisper, "models/ggml-large-v3-turbo-q8_0.bin"))),
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()), ytDlp: fs.existsSync(path.join(process.cwd(), "yt-dlp.exe")),
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
