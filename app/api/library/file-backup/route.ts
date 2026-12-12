import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { BackupBusyError, BackupConfigurationError, configureMediaBackup, getMediaBackupStatus, startMediaBackup } from "@/lib/media-backup-service";

export const dynamic = "force-dynamic";

export async function GET() {
  if ((await getSessionUser())?.role !== "ADMIN") return forbidden("관리자만 파일 백업 상태를 확인할 수 있습니다.");
  return NextResponse.json(await getMediaBackupStatus());
}

async function checkWriteAccess(user: Awaited<ReturnType<typeof getSessionUser>>, includeFiles = true) {
  if (user?.role !== "ADMIN") return forbidden("관리자만 파일 백업을 설정하거나 실행할 수 있습니다.");
  if (includeFiles && !user.secretMode && await prisma.media.count({ where: { isHidden: true } })) {
    return forbidden("숨긴 영상이 포함됩니다. 시크릿 모드를 켠 뒤 파일 백업을 설정하거나 시작해 주세요.");
  }
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  const destination: unknown = body?.destination;
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden("관리자만 파일 백업을 설정할 수 있습니다.");
  if (typeof destination !== "string" || destination.length > 2048 || destination.includes("\0")) {
    return NextResponse.json({ error: "백업 폴더 경로를 입력해 주세요." }, { status: 400 });
  }
  const folder = destination.trim();
  const denied = await checkWriteAccess(user, Boolean(folder));
  if (denied) return denied;
  try {
    await configureMediaBackup(folder);
    if (folder) startMediaBackup();
    return NextResponse.json(await getMediaBackupStatus());
  } catch (error) {
    if (error instanceof BackupBusyError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof BackupConfigurationError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "백업 설정을 저장하지 못했습니다. 폴더 연결 및 쓰기 권한을 확인해 주세요." }, { status: 500 });
  }
}

export async function POST() {
  const denied = await checkWriteAccess(await getSessionUser());
  if (denied) return denied;
  if (!(await getMediaBackupStatus()).destination) return NextResponse.json({ error: "백업 폴더를 먼저 저장해 주세요." }, { status: 400 });
  if (!startMediaBackup(true)) return NextResponse.json({ error: "파일 백업이 이미 진행 중입니다." }, { status: 409 });
  return NextResponse.json(await getMediaBackupStatus(), { status: 202 });
}
