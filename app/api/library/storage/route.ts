import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { PUBLIC_MEDIA_DIR, lowQualityPath } from "@/lib/media-files";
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
    const preview = original.kind === "present" || original.kind === "missing"
      ? await inspector.inspect(lowQualityPath(filePath)) : null;
    return { original, preview };
  });
  for (const { original, preview } of files) {
    if (original.kind === "unavailable") offlineFiles++;
    if (original.kind === "missing") missingFiles++;
    if (original.kind === "present") libraryBytes += original.bytes;
    if (preview?.kind === "present") libraryBytes += preview.bytes;
  }

  const status = await statusCheck;
  return NextResponse.json({ mediaCount: medias.length, libraryBytes, missingFiles, offlineFiles, downloadDir, disk: status.disk, status });
}
