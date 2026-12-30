// 인물 사진첩 공용 타입·상수 (클라이언트·서버 공용)

export const PHOTO_CATEGORIES = [
  { id: "fancam", label: "직찍" },
  { id: "editorial", label: "화보" },
  { id: "airport", label: "공항" },
  { id: "concept", label: "컨셉" },
  { id: "sns", label: "SNS" },
  { id: "other", label: "기타" },
] as const;

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number]["id"];

const VALID_CATEGORIES = new Set<string>(PHOTO_CATEGORIES.map(c => c.id));

export function normalizePhotoCategory(value: unknown, fallback: PhotoCategory = "other"): PhotoCategory {
  return typeof value === "string" && VALID_CATEGORIES.has(value) ? (value as PhotoCategory) : fallback;
}

export function photoCategoryLabel(category: string): string {
  return PHOTO_CATEGORIES.find(c => c.id === category)?.label ?? "기타";
}

export interface PersonPhotoItem {
  id: string;
  personId: string;
  userId: string | null;
  width: number | null;
  height: number | null;
  fileSize: number;
  category: PhotoCategory;
  caption: string;
  takenAt: string | null;
  sourceUrl: string | null;
  sourcePageUrl: string | null;
  createdAt: string;
  /** 클라이언트 렌더링용 API 이미지 경로 */
  src: string;
  /** 썸네일 축소 경로 (그리드용) */
  thumbSrc: string;
}

export interface WebPhotoCandidate {
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number | null;
  height: number | null;
  sourcePageUrl?: string | null;
  alreadySaved?: boolean;
}

/** 저장 결과 안내. 실패가 하나라도 있으면 빠뜨리지 않고 알린다 */
export function photoSaveMessage(
  { added, duplicates, failed, reason }: { added: number; duplicates: number; failed: number; reason?: string },
): { text: string; type: "success" | "info" | "error" } {
  const text = [
    added && `${added}장을 사진첩에 저장했습니다.`,
    duplicates && `이미 있는 ${duplicates}장은 건너뛰었습니다.`,
    failed && `${failed}장은 저장하지 못했습니다${reason ? `: ${reason}` : "."}`,
  ].filter(Boolean).join(" ");
  return { text, type: failed ? "error" : added ? "success" : "info" };
}

export function personPhotoSrc(personId: string, photoId: string, width?: number): string {
  const base = `/api/persons/${encodeURIComponent(personId)}/photos/${encodeURIComponent(photoId)}`;
  return width ? `${base}?width=${width}` : base;
}

export function personPhotoProxySrc(personId: string, imageUrl: string, referer?: string | null, width?: number): string {
  const params = new URLSearchParams({ url: imageUrl });
  if (referer) params.set("referer", referer);
  if (width) params.set("width", String(width));
  return `/api/persons/${encodeURIComponent(personId)}/photos/proxy?${params.toString()}`;
}
