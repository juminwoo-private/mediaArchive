import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { resolveMediaPath } from "@/lib/media-files";
import { probeMediaInfo } from "@/lib/media-probe";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";

const REFRESH_BATCH_LIMIT = 200;
const globalRefresh = globalThis as unknown as { __refreshInfoRunning?: boolean };

/** 길이·해상도·용량 정보가 비어 있는 기존 영상을 파일에서 읽어 채운다 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (globalRefresh.__refreshInfoRunning) {
    return NextResponse.json({ error: "이미 영상 정보 새로고침이 진행 중입니다" }, { status: 409 });
  }

  globalRefresh.__refreshInfoRunning = true;
  try {
    const targets = await prisma.media.findMany({
      where: {
        AND: visibleMediaWhere(user),
        ...(user.role !== "ADMIN" ? { userId: user.id } : {}),
        filePath: { not: "" },
        OR: [{ durationSec: null }, { fileSize: null }],
      },
      orderBy: { createdAt: "desc" },
      take: REFRESH_BATCH_LIMIT,
      select: { id: true, filePath: true, durationSec: true, width: true, height: true },
    });

    const checkAllowed = await inspectAllowedMediaPath();
    let updated = 0;
    let failed = 0;
    for (const media of targets) {
      const checked = await checkAllowed(media.filePath);
      if (checked.kind !== "available") {
        failed++;
        continue;
      }
      const info = await probeMediaInfo(resolveMediaPath(checked.path));
      if (info.fileSize === null) {
        failed++;
        continue;
      }
      await prisma.media.update({
        where: { id: media.id },
        data: {
          durationSec: media.durationSec ?? info.durationSec,
          width: media.width ?? info.width,
          height: media.height ?? info.height,
          fileSize: info.fileSize,
        },
      });
      updated++;
    }
    return NextResponse.json({ checked: targets.length, updated, failed });
  } finally {
    globalRefresh.__refreshInfoRunning = false;
  }
}
