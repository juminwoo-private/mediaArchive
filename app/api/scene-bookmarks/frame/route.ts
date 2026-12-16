import { forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { captureOutfitFrame } from "@/lib/outfit-capture";
import { isSceneMediaId, isSceneTime } from "@/lib/scene-bookmark-data";
import { findBookmarkMedia, hasSceneBookmark } from "@/lib/scene-bookmarks";

const maxPending = 24;
let pending = 0;
let captures = Promise.resolve();

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const params = new URL(req.url).searchParams;
  if (user.secretMode || params.get("accountId") !== user.id) return forbidden();
  const mediaId = params.get("mediaId");
  const rawTime = params.get("t");
  const time = Number(rawTime);
  if (!isSceneMediaId(mediaId) || !rawTime?.trim() || !isSceneTime(time)) return notFound();
  const media = await findBookmarkMedia(user, mediaId);
  if (!media?.filePath || !await hasSceneBookmark(user.id, mediaId, time)) return notFound();
  // The frame extractor is shared with outfit capture and runs one job at a time.
  if (pending >= maxPending) return new Response(null, { status: 503 });
  pending++;
  const capture = captures.then(() => req.signal.aborted ? null : captureOutfitFrame(media.filePath, time));
  captures = capture.then(() => {}, () => {});
  try {
    const image = await capture;
    if (!image) return notFound();
    return new Response(new Uint8Array(image), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" },
    });
  } catch {
    return notFound();
  } finally {
    pending--;
  }
}
