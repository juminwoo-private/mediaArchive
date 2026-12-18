import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { LOW_QUALITY_HEIGHTS, PUBLIC_MEDIA_DIR, lowQualityPath } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getDownloadStorageStatus } from "@/lib/media-storage";
import { inspectInBatches, mediaFileInspector } from "@/lib/media-file-state";

export const dynamic = "force-dynamic";

/** 저장 공간: 라이브러리 영상 용량 합계와 저장 폴더가 있는 디스크의 남은 공간 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const [medias, setting] = await Promise.all([
    prisma.media.findMany({ where: visibleMediaWhere(user), select: { filePath: true } }),
    prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } }),
  ]);
  const downloadDir = setting?.value?.trim() || PUBLIC_MEDIA_DIR;
  const statusCheck = getDownloadStorageStatus(downloadDir);

  let libraryBytes = 0;
  let missingFiles = 0;
  let offlineFiles = 0;
  const inspector = mediaFileInspector();
  const files = await inspectInBatches(medias, async ({ filePath }) => {
    const original = await inspector.inspect(filePath);
    // 720p·480p 사본도 용량에 넣는다
    const copies = original.kind === "present" || original.kind === "missing"
      ? await Promise.all(LOW_QUALITY_HEIGHTS.map(height => inspector.inspect(lowQualityPath(filePath, height)))) : [];
    return { original, copies };
  });
  for (const { original, copies } of files) {
    if (original.kind === "unavailable") offlineFiles++;
    if (original.kind === "missing") missingFiles++;
    if (original.kind === "present") libraryBytes += original.bytes;
    for (const copy of copies) if (copy.kind === "present") libraryBytes += copy.bytes;
  }

  const status = await statusCheck;
  return NextResponse.json({ mediaCount: medias.length, libraryBytes, missingFiles, offlineFiles, downloadDir, disk: status.disk, status });
}
