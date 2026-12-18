// 홈 상단 "오늘의 추천" 배너와 가로 줄 구성 (서버 전용).
// 서버에서 계산해 넘기므로 화면 첫 표시와 하이드레이션 결과가 같고, 같은 날에는 새로고침해도 같은 추천이 보인다.
import type { ProgressInfo } from "@/lib/library-data";

const LATEST_LIMIT = 8;
// 이보다 적으면 줄이 허전해 보여 만들지 않는다
const MIN_ROW_ITEMS = 3;

interface FeedSource {
  id: string;
  viewCount: number;
  thumbnailPath: string | null;
  person: { id?: string; name: string } | null;
  durationSec?: number | null;
  createdAt?: string | Date;
  title?: string;
  tags?: { tag: { name: string } }[];
}

export interface HomeFeedOptions {
  pinnedArtistId?: string | null;
  followedArtistIds?: readonly string[];
}

export type HomeRowKind = "latest" | "person" | "favorites" | "popular" | "unwatched";

export interface HomeRow {
  kind: HomeRowKind;
  title: string;
  ids: string[];
}

export interface HomeFeed {
  featuredId: string | null;
  featuredReason: string | null;
  rows: HomeRow[];
}

export function homeDaypart(now: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour >= 6 && hour < 11) return { id: "morning", label: "아침 추천", length: "짧은 영상", fits: (seconds: number) => seconds <= 300 };
  if (hour >= 11 && hour < 15) return { id: "lunch", label: "점심 추천", length: "쉬는 시간에 보기 좋은 영상", fits: (seconds: number) => seconds <= 600 };
  if (hour >= 15 && hour < 19) return { id: "afternoon", label: "오후 추천", length: "잠깐 보기 좋은 영상", fits: (seconds: number) => seconds <= 900 };
  if (hour >= 19 && hour < 24) return { id: "evening", label: "저녁 추천", length: "길게 즐길 영상", fits: (seconds: number) => seconds >= 480 };
  return { id: "night", label: "새벽 추천", length: "짧게 보고 마무리할 영상", fits: (seconds: number) => seconds <= 300 };
}

export function archiveDay(now: Date): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

// 날짜별로 정해지는 섞인 순서
function dailyShuffle<T extends { id: string }>(list: T[], day: string): T[] {
  const rank = (id: string) => {
    let hash = 2166136261;
    for (const ch of id + day) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    return hash >>> 0;
  };
  return [...list].sort((a, b) => rank(a.id) - rank(b.id));
}

/** media는 최근 추가순이어야 한다 (인물 줄이 최신 영상부터 보이도록) */
export function buildHomeFeed(
  media: FeedSource[],
  favorites: Set<string>,
  progress: Map<string, ProgressInfo>,
  loggedIn: boolean,
  now = new Date(),
  rowSize = LATEST_LIMIT,
  hiddenSections: readonly string[] = [],
  options?: HomeFeedOptions,
): HomeFeed {
  const day = archiveDay(now);
  const period = homeDaypart(now);
  const recommendationSeed = `${day}:${period.id}`;
  const unwatched = media.filter(m => !progress.has(m.id));
  const withThumb = (list: FeedSource[]) => list.filter(m => m.thumbnailPath);
  const favoritePeople = new Set(media.filter(m => favorites.has(m.id) && m.person).map(m => m.person!.name));
  const fromFavoritePerson = loggedIn
    ? withThumb(unwatched.filter(m => m.person && favoritePeople.has(m.person.name) && !favorites.has(m.id)))
    : [];
  const fresh = withThumb(loggedIn ? unwatched : media);
  const timeSuitable = (item: FeedSource) => !!item.durationSec && period.fits(item.durationSec);
  const pickFromCandidates = (pool: FeedSource[]) => {
    const thumbPool = withThumb(pool);
    if (!thumbPool.length) return undefined;
    const poolUnwatched = thumbPool.filter(m => !progress.has(m.id));
    return (
      dailyShuffle(poolUnwatched.filter(timeSuitable), recommendationSeed)[0]
      ?? dailyShuffle(poolUnwatched, recommendationSeed)[0]
      ?? dailyShuffle(thumbPool.filter(timeSuitable), recommendationSeed)[0]
      ?? dailyShuffle(thumbPool, recommendationSeed)[0]
    );
  };
  const pinnedArtistId = loggedIn ? options?.pinnedArtistId?.trim() || null : null;
  const pinnedArtistPick = pinnedArtistId
    ? pickFromCandidates(media.filter(m => m.person?.id === pinnedArtistId))
    : undefined;
  const followedSet = loggedIn && options?.followedArtistIds?.length ? new Set(options.followedArtistIds) : null;
  const followedArtistPick = !pinnedArtistPick && followedSet
    ? pickFromCandidates(media.filter(m => m.person?.id && followedSet.has(m.person.id)))
    : undefined;
  const recent = (item: FeedSource) => item.createdAt && new Date(item.createdAt).getTime() >= now.getTime() - 14 * 86_400_000;
  const music = (item: FeedSource) => [item.title ?? "", ...(item.tags?.map(({ tag }) => tag.name) ?? [])]
    .some(text => /라이브|뮤직비디오|뮤비|무대|직캠|공연|\blive\b|\bm\/?v\b|\bfancam\b|\bconcert\b/i.test(text));
  const context = period.id === "morning"
    ? { reason: "최근 추가된 영상", items: fresh.filter(recent) }
    : period.id === "evening" && loggedIn
      ? { reason: "즐겨찾기에 담아 둔 영상", items: withThumb(media.filter(item => favorites.has(item.id))) }
      : period.id === "night"
        ? { reason: "음악과 라이브 무대", items: withThumb(media.filter(music)) }
        : null;
  const contextualPick = context ? dailyShuffle(context.items.filter(timeSuitable), recommendationSeed)[0]
    ?? dailyShuffle(context.items, recommendationSeed)[0] : undefined;
  const preferredPick = pinnedArtistPick ?? followedArtistPick;
  const featured = preferredPick
    ?? contextualPick
    ?? dailyShuffle(fromFavoritePerson.filter(timeSuitable), recommendationSeed)[0]
    ?? dailyShuffle(fresh.filter(timeSuitable), recommendationSeed)[0]
    ?? dailyShuffle(fromFavoritePerson, recommendationSeed)[0]
    ?? dailyShuffle(fresh, recommendationSeed)[0]
    ?? dailyShuffle(withThumb(media), recommendationSeed)[0];
  const reason = !featured ? null
    : pinnedArtistPick ? `고정 가수 ${pinnedArtistPick.person!.name}의 추천 무대`
    : followedArtistPick ? `관심 가수 ${followedArtistPick.person!.name}의 추천 무대`
    : contextualPick ? context?.reason
    : fromFavoritePerson.some(m => m.id === featured.id) ? `즐겨찾기한 ${featured.person!.name}의 다른 영상`
    : loggedIn && !progress.has(featured.id) ? "아직 보지 않은 영상에서 골랐어요"
    : "라이브러리에서 고른 오늘의 영상";
  const featuredReason = featured && timeSuitable(featured) ? `${period.length} · ${reason}` : reason ?? null;

  const rows: HomeRow[] = [];
  const discovered = new Set(featured && !hiddenSections.includes("hero") ? [featured.id] : []);
  const addRow = (kind: HomeRowKind, title: string, list: FeedSource[], minItems = MIN_ROW_ITEMS, distinct = false) => {
    if (hiddenSections.includes(kind)) return;
    const candidates = distinct ? list.filter(m => !discovered.has(m.id)) : list;
    if (candidates.length < minItems) return;
    const limit = kind === "latest" ? Math.min(rowSize, LATEST_LIMIT) : rowSize;
    const ids = candidates.slice(0, limit).map(m => m.id);
    rows.push({ kind, title, ids });
    if (distinct) ids.forEach(id => discovered.add(id));
  };

  addRow("latest", "새로 추가한 영상", media, 1, true);

  if (loggedIn && !hiddenSections.includes("person")) {
    // 최애 인물: 즐겨찾기한 영상 2점 + 본 영상 1점
    const scores = new Map<string, number>();
    for (const m of media) {
      if (!m.person) continue;
      const score = (favorites.has(m.id) ? 2 : 0) + (progress.has(m.id) ? 1 : 0);
      if (score) scores.set(m.person.name, (scores.get(m.person.name) ?? 0) + score);
    }
    // 줄을 채울 만큼 영상이 있는 인물 중 점수가 가장 높은 인물
    const topPerson = [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => ({ name, list: media.filter(m => m.person?.name === name) }))
      .find(p => p.list.length >= MIN_ROW_ITEMS);
    if (topPerson) addRow("person", `${topPerson.name} 모아보기`, topPerson.list);
  }
  if (loggedIn && !hiddenSections.includes("favorites")) {
    // 즐겨찾기는 직접 고른 영상이라 1개만 있어도 보여준다
    addRow("favorites", "즐겨찾기", media.filter(m => favorites.has(m.id)), 1);
  }
  if (!hiddenSections.includes("popular")) addRow("popular", "인기 영상", media.filter(m => m.viewCount > 0).sort((a, b) => b.viewCount - a.viewCount), MIN_ROW_ITEMS, true);
  if (loggedIn && !hiddenSections.includes("unwatched")) addRow("unwatched", "아직 안 본 영상", dailyShuffle(unwatched, day), MIN_ROW_ITEMS, true);

  return { featuredId: featured?.id ?? null, featuredReason, rows };
}
