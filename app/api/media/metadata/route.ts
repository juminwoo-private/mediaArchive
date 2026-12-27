import { NextResponse } from "next/server";
import { getMetadata } from "@/lib/downloader";
import { fetchQuickLinkMetadata } from "@/lib/external-metadata";
import { findDuplicateMedia } from "@/lib/media-db";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { canViewMedia } from "@/lib/media-visibility";
import { findActiveDownloadByUrl } from "@/lib/download-queue";
import { resolveExternalMediaUrl, validateExternalMediaUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const body = await req.json().catch(() => null);
    const urlCheck = validateExternalMediaUrl(body?.url);
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }
    const url = await resolveExternalMediaUrl(urlCheck.url);
    const saveMode = body?.saveMode === "link" ? "link" : "download";

    // 미리보기 단계에서 이미 저장된 영상·진행 중인 다운로드인지 알려 불필요한 등록·중복 다운로드를 막는다
    const [metadata, duplicate, activeJob] = await Promise.all([
      saveMode === "link" ? fetchQuickLinkMetadata(url) : getMetadata(url),
      findDuplicateMedia(url),
      findActiveDownloadByUrl ? findActiveDownloadByUrl(url) : Promise.resolve(null),
    ]);
    const visibleActiveJob = activeJob && (user.role === "ADMIN" || activeJob.userId === user.id)
      ? { id: activeJob.id, status: activeJob.status, title: activeJob.title }
      : null;
    return NextResponse.json({
      ...metadata,
      type: "VIDEO",
      duplicate: duplicate && canViewMedia(user, duplicate) ? { id: duplicate.id, title: duplicate.title } : null,
      activeJob: visibleActiveJob,
    });
  } catch (error: unknown) {
    console.error("[api/media/metadata POST]", error);
    return NextResponse.json({ error: "영상 정보를 불러오지 못했습니다." }, { status: 500 });
  }
}
