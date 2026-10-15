import { NextResponse } from "next/server";
import { getMetadata } from "@/lib/downloader";
import { findDuplicateMedia } from "@/lib/media-db";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { canViewMedia } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { url } = await req.json();
    if (!url) {
      return NextResponse.json({ error: "URL is required" }, { status: 400 });
    }

    // 미리보기 단계에서 이미 저장된 영상인지 알려 불필요한 다운로드를 막는다
    const [metadata, duplicate] = await Promise.all([getMetadata(url), findDuplicateMedia(url)]);
    return NextResponse.json({
      ...metadata,
      duplicate: duplicate && canViewMedia(user, duplicate) ? { id: duplicate.id, title: duplicate.title } : null,
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
