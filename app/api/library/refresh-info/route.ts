import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { resolveMediaPath } from "@/lib/media-files";
import { probeMediaInfo } from "@/lib/media-probe";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/** 길이·해상도·용량 정보가 비어 있는 기존 영상을 파일에서 읽어 채운다 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const targets = await prisma.media.findMany({
    where: { AND: visibleMediaWhere(user), OR: [{ durationSec: null }, { fileSize: null }] },
    select: { id: true, filePath: true, durationSec: true, width: true, height: true },
  });

  let updated = 0;
  let failed = 0;
  for (const media of targets) {
    const info = await probeMediaInfo(resolveMediaPath(media.filePath));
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
}
