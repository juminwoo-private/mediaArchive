export const HOME_SECTIONS = [
  ["hero", "오늘의 한 장"],
  ["continue", "이어서 보기"],
  ["latest", "새로 추가한 영상"],
  ["people", "인물별 보기"],
  ["curation", "오늘의 놀이"],
  ["memories", "그날의 아카이브"],
  ["stages", "무대 컬렉션"],
  ["following", "팔로우한 무대"],
  ["mood", "컬러 탐색"],
  ["topics", "주제로 탐색"],
  ["person", "가수별 모아보기"],
  ["favorites", "즐겨찾기"],
  ["popular", "인기 영상"],
  ["unwatched", "안 본 영상"],
] as const;

export type HomeSection = (typeof HOME_SECTIONS)[number][0];
export type HomeRailSize = "small" | "medium" | "large";

export interface HomePreferences {
  order: HomeSection[];
  hidden: HomeSection[];
  artistId: string;
  size: HomeRailSize;
  count: number;
}

const sectionIds = HOME_SECTIONS.map(([id]) => id);
const coreSections: HomeSection[] = ["hero", "continue", "latest", "people", "curation"];
export const DEFAULT_HOME_PREFERENCES: HomePreferences = {
  order: sectionIds,
  hidden: sectionIds.filter(id => !coreSections.includes(id)),
  artistId: "",
  size: "medium",
  count: 8,
};

/** 홈에서 숨긴 섹션도 보관함 탐색에서는 개인 설정을 바꾸지 않고 열 수 있다. */
export function archiveBrowsePreferences(saved: HomePreferences): HomePreferences {
  return {
    ...saved,
    order: ["mood", "topics", "stages", "following", "memories", "person", "favorites", "popular", "unwatched"],
    hidden: coreSections,
  };
}

export const HOME_RAIL_COUNTS = [4, 6, 8, 12, 16, 24] as const;
export const HOME_RAIL_SIZES: { value: HomeRailSize; label: string }[] = [
  { value: "small", label: "작게" },
  { value: "medium", label: "보통" },
  { value: "large", label: "크게" },
];

export function normalizeHomePreferences(input: unknown): HomePreferences {
  if (!input || typeof input !== "object") return DEFAULT_HOME_PREFERENCES;
  const { order, hidden, artistId, size, count } = input as Partial<HomePreferences>;
  const isSection = (value: unknown): value is HomeSection => sectionIds.includes(value as HomeSection);
  return {
    order: [...new Set([...(Array.isArray(order) ? order.filter(isSection) : []), ...sectionIds])],
    hidden: Array.isArray(hidden) ? [...new Set(hidden.filter(isSection))] : DEFAULT_HOME_PREFERENCES.hidden,
    artistId: typeof artistId === "string" ? artistId.trim().slice(0, 100) : "",
    size: HOME_RAIL_SIZES.some(option => option.value === size) ? size! : "medium",
    count: HOME_RAIL_COUNTS.some(option => option === count) ? count! : DEFAULT_HOME_PREFERENCES.count,
  };
}
