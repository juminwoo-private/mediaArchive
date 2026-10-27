import type { SessionUser } from "@/lib/api-auth";
import { savedViews } from "@/lib/saved-views";
import { queryLibrary } from "@/lib/library-query";
import { parseLibraryFilter } from "@/lib/media-filter";
import { getThumbnailSrc } from "@/lib/media-url";
import type { SmartPlaylistSummary } from "@/lib/playlist-display";

/** 실제 보관함과 동일한 검색·시청 상태·공개 범위로 카드의 영상 수와 표지를 구한다. */
export async function smartPlaylistSummaries(user: SessionUser): Promise<SmartPlaylistSummary[]> {
  const views = await savedViews(user.id);
  const summaries: SmartPlaylistSummary[] = [];
  for (const view of views) {
    const filter = parseLibraryFilter(Object.fromEntries(new URLSearchParams(view.query)));
    const { total, items } = await queryLibrary(filter, user, 1, 1);
    const first = items[0];
    summaries.push({ ...view, count: total, firstMediaId: first?.id ?? null, cover: first ? getThumbnailSrc(first.id, first.thumbnailPath) : null });
  }
  return summaries;
}
