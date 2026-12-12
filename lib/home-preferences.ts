export const HOME_SECTIONS = [
  ["hero", "시간대 추천"],
  ["continue", "이어서 보기"],
  ["latest", "새로 추가한 영상"],
  ["memories", "그날의 아카이브"],
  ["curation", "오늘의 큐레이션"],
  ["people", "인물별 보기"],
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
export const DEFAULT_HOME_PREFERENCES: HomePreferences = {
  order: sectionIds,
  hidden: [],
  artistId: "",
  size: "medium",
  count: 12,
};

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
    hidden: Array.isArray(hidden) ? [...new Set(hidden.filter(isSection))] : [],
    artistId: typeof artistId === "string" ? artistId.trim().slice(0, 100) : "",
    size: HOME_RAIL_SIZES.some(option => option.value === size) ? size! : "medium",
    count: HOME_RAIL_COUNTS.some(option => option === count) ? count! : 12,
  };
}
