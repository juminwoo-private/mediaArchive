import { forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { isSceneMediaId, isSceneTime } from "@/lib/scene-bookmark-data";
import { findBookmarkMedia, getBookmarkTimes, importSceneBookmarks, writeSceneBookmark } from "@/lib/scene-bookmarks";

function response(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function currentOwner(accountId: unknown) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (user.id !== accountId || user.secretMode) return forbidden("현재 모드에서는 장면을 저장할 수 없습니다.");
  return user;
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const user = await currentOwner(params.get("accountId"));
  if (user instanceof Response) return user;
  const mediaId = params.get("mediaId");
  if (!isSceneMediaId(mediaId)) return response({ error: "영상이 필요합니다." }, 400);
  if (!await findBookmarkMedia(user, mediaId)) return notFound("영상을 찾을 수 없습니다.");
  return response({ times: await getBookmarkTimes(user.id, mediaId) });
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null);
  if (!isSceneMediaId(body?.mediaId) || !isSceneTime(body?.timeSec) || typeof body?.saved !== "boolean") {
    return response({ error: "장면 정보가 올바르지 않습니다." }, 400);
  }
  const user = await currentOwner(body.accountId);
  if (user instanceof Response) return user;
  if (!await findBookmarkMedia(user, body.mediaId)) return notFound("영상을 찾을 수 없습니다.");
  await writeSceneBookmark(user.id, body.mediaId, body.timeSec, body.saved);
  return response({ times: await getBookmarkTimes(user.id, body.mediaId) });
}

function isLegacyItem(item: unknown): item is { mediaId: string; times: number[] } {
  if (!item || typeof item !== "object" || !("mediaId" in item) || !("times" in item)) return false;
  return isSceneMediaId(item.mediaId) && Array.isArray(item.times) && item.times.length >= 1
    && item.times.length <= 100 && item.times.every(isSceneTime);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.items) || body.items.length > 20 || !body.items.every(isLegacyItem)) {
    return response({ error: "기존 장면 정보가 올바르지 않습니다." }, 400);
  }
  const user = await currentOwner(body.accountId);
  if (user instanceof Response) return user;
  return response({ imported: await importSceneBookmarks(user, body.items) });
}
