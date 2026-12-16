export const sceneBookmarkPage = "/history?tab=scenes";
export const legacyBookmarkPrefix = "media-archive:scene-bookmarks:";
export const sceneBookmarkApi = "/api/scene-bookmarks";

export const isSceneTime = (time: unknown): time is number => typeof time === "number" && Number.isFinite(time) && time >= 0;
export const isSceneMediaId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,128}$/.test(id);

export function legacySceneTimes(value: string) {
  return [...new Set(value.split(",").filter(Boolean).map(Number).filter(isSceneTime))];
}

export function scenePlaybackHref(mediaId: string, timeSec: number, returnTo: string) {
  return `/play/${encodeURIComponent(mediaId)}?${new URLSearchParams({ t: String(timeSec), autoplay: "1", return: returnTo })}`;
}
