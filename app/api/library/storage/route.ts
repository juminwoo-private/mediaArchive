import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { PUBLIC_MEDIA_DIR, lowQualityPath, resolveMediaPath } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { isFolderReachable, isNetworkPath } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

/** 저장 공간: 라이브러리 영상 용량 합계와 저장 폴더가 있는 디스크의 남은 공간 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const [medias, setting] = await Promise.all([
    prisma.media.findMany({ where: visibleMediaWhere(user), select: { filePath: true } }),
    prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } }),
  ]);

  let libraryBytes = 0;
  let missingFiles = 0;
  let offlineFiles = 0;
  for (const m of medias) {
    // 끊긴 NAS 폴더에 동기 확인을 하면 서버 전체가 멈추므로 건너뛰고 따로 센다
    if (isNetworkPath(m.filePath) && !await isFolderReachable(path.dirname(m.filePath))) {
      offlineFiles++;
      continue;
    }
    const fullPath = resolveMediaPath(m.filePath);
    if (fs.existsSync(fullPath)) libraryBytes += fs.statSync(fullPath).size;
    else missingFiles++;
    // 밖에서 볼 때 쓰는 720p 사본도 같은 디스크를 쓴다
    const lowPath = lowQualityPath(m.filePath);
    if (fs.existsSync(lowPath)) libraryBytes += fs.statSync(lowPath).size;
  }

  const downloadDir = setting?.value?.trim() || PUBLIC_MEDIA_DIR;
  let disk: { freeBytes: number; totalBytes: number } | null = null;
  try {
    const reachable = isNetworkPath(downloadDir) ? await isFolderReachable(downloadDir) : fs.existsSync(downloadDir);
    const stats = await fs.promises.statfs(reachable ? downloadDir : process.cwd());
    disk = { freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize };
  } catch {
    disk = null;
  }

  return NextResponse.json({ mediaCount: medias.length, libraryBytes, missingFiles, offlineFiles, downloadDir, disk });
}
