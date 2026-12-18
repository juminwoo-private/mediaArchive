import { NextResponse } from "next/server";
import { forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import {
  SHARE_EXPIRY_OPTIONS,
  createManagedShareLink,
  listManagedShareLinks,
  type ShareExpiryOption,
} from "@/lib/share-links";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { searchParams } = new URL(request.url);
  const mediaId = searchParams.get("mediaId")?.trim() ?? "";
  if (!mediaId) {
    return NextResponse.json({ error: "영상 ID를 확인해 주세요." }, { status: 400 });
  }
  const links = await listManagedShareLinks(user, mediaId);
  return NextResponse.json({ links }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null) as {
    mediaId?: unknown;
    startSec?: unknown;
    allowRelated?: unknown;
    expiresIn?: unknown;
  } | null;

  const mediaId = typeof body?.mediaId === "string" ? body.mediaId.trim() : "";
  if (!mediaId) {
    return NextResponse.json({ error: "영상 ID를 확인해 주세요." }, { status: 400 });
  }

  const startSec = typeof body?.startSec === "number" && Number.isFinite(body.startSec) && body.startSec >= 0
    ? Math.floor(body.startSec)
    : 0;
  const allowRelated = body?.allowRelated === true;
  const expiresIn: ShareExpiryOption = typeof body?.expiresIn === "string" && (SHARE_EXPIRY_OPTIONS as readonly string[]).includes(body.expiresIn)
    ? body.expiresIn as ShareExpiryOption
    : "7d";

  const result = await createManagedShareLink(user, { mediaId, startSec, allowRelated, expiresIn });
  if (result.status === "not_found") {
    return notFound("영상을 찾을 수 없습니다.");
  }
  if (result.status !== "ok") {
    return forbidden("시크릿 영상은 공유 링크를 발급할 수 없습니다.");
  }

  return NextResponse.json({
    token: result.token,
    path: result.path,
    link: result.link,
  }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}
