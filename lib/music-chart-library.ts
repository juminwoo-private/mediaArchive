import type { SessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getYouTubeVideoId } from "@/lib/media-url";
import { chartVideos } from "@/lib/music-charts";

export async function chartLibraryMatches(user: SessionUser): Promise<Record<string, string>> {
  const ids = [...new Set(Object.values(chartVideos).map(video => video.id))];
  const visible = await prisma.media.findMany({
    where: {
      type: "VIDEO",
      AND: [visibleMediaWhere(user), { OR: ids.map(id => ({ sourceUrl: { contains: id } })) }],
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true, sourceUrl: true },
  });
  const expected = new Set(ids);
  const matches: Record<string, string> = {};
  for (const media of visible) {
    if (!media.sourceUrl || !URL.canParse(media.sourceUrl)) continue;
    const url = new URL(media.sourceUrl);
    if (!["http:", "https:"].includes(url.protocol)) continue;
    const hostname = url.hostname;
    if (hostname !== "youtu.be" && hostname !== "youtube.com" && !hostname.endsWith(".youtube.com")) continue;
    const id = url.pathname === "/watch" ? url.searchParams.get("v") : getYouTubeVideoId(url.origin + url.pathname);
    if (id && expected.has(id) && !matches[id]) matches[id] = media.id;
  }
  return matches;
}
