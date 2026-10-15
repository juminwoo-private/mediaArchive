// 홈 상단 "오늘의 추천" 배너와 가로 줄 구성 (서버 전용).
// 서버에서 계산해 넘기므로 화면 첫 표시와 하이드레이션 결과가 같고, 같은 날에는 새로고침해도 같은 추천이 보인다.
import type { ProgressInfo } from "@/lib/library-data";

const ROW_SIZE = 12;
// 이보다 적으면 줄이 허전해 보여 만들지 않는다
const MIN_ROW_ITEMS = 3;

interface FeedSource {
  id: string;
  viewCount: number;
  thumbnailPath: string | null;
  person: { name: string } | null;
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

// 날짜별로 정해지는 섞인 순서
function dailyShuffle<T extends { id: string }>(list: T[], day: string): T[] {
  const rank = (id: string) => {
    let hash = 0;
    for (const ch of day + id) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    return hash;
  };
  return [...list].sort((a, b) => rank(a.id) - rank(b.id));
}

/** media는 최근 추가순이어야 한다 (인물 줄이 최신 영상부터 보이도록) */
export function buildHomeFeed(
  media: FeedSource[],
  favorites: Set<string>,
  progress: Map<string, ProgressInfo>,
  loggedIn: boolean,
): HomeFeed {
  const day = new Date().toISOString().slice(0, 10);
  const unwatched = media.filter(m => !progress.has(m.id));
  const withThumb = (list: FeedSource[]) => list.filter(m => m.thumbnailPath);
  const favoritePeople = new Set(media.filter(m => favorites.has(m.id) && m.person).map(m => m.person!.name));
  const fromFavoritePerson = loggedIn
    ? withThumb(unwatched.filter(m => m.person && favoritePeople.has(m.person.name) && !favorites.has(m.id)))
    : [];
  const featured = dailyShuffle(fromFavoritePerson, day)[0]
    ?? dailyShuffle(withThumb(loggedIn ? unwatched : media), day)[0]
    ?? dailyShuffle(withThumb(media), day)[0];
  const featuredReason = !featured ? null : fromFavoritePerson.some(m => m.id === featured.id)
    ? `즐겨찾기한 ${featured.person!.name}의 다른 영상`
    : loggedIn && !progress.has(featured.id) ? "아직 보지 않은 영상에서 골랐어요"
    : "라이브러리에서 고른 오늘의 영상";

  const rows: HomeRow[] = [];
  const discovered = new Set(featured ? [featured.id] : []);
  const addRow = (kind: HomeRowKind, title: string, list: FeedSource[], minItems = MIN_ROW_ITEMS, distinct = false) => {
    const candidates = distinct ? list.filter(m => !discovered.has(m.id)) : list;
    if (candidates.length < minItems) return;
    const ids = candidates.slice(0, ROW_SIZE).map(m => m.id);
    rows.push({ kind, title, ids });
    if (distinct) ids.forEach(id => discovered.add(id));
  };

  addRow("latest", "새로 추가한 영상", media, 1, true);

  if (loggedIn) {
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
    // 즐겨찾기는 직접 고른 영상이라 1개만 있어도 보여준다
    addRow("favorites", "즐겨찾기", media.filter(m => favorites.has(m.id)), 1);
  }
  addRow("popular", "다른 영상도 둘러보세요", media.filter(m => m.viewCount > 0).sort((a, b) => b.viewCount - a.viewCount), MIN_ROW_ITEMS, true);
  if (loggedIn) addRow("unwatched", "아직 안 본 영상", dailyShuffle(unwatched, day), MIN_ROW_ITEMS, true);

  return { featuredId: featured?.id ?? null, featuredReason, rows };
}
