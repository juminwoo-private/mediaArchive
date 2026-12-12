import type { DownloadStorageStatus } from "@/lib/media-storage";

export type StorageDashboard = {
  folder: string;
  connection: DownloadStorageStatus;
  media: { audio: number; audioBytes: number; videoBytes: number; imageBytes: number; video: number; image: number; link: number; recordedBytes: number; unknownSizes: number };
  backup: { configured: boolean; running: boolean; lastSuccess: string | null; error: boolean };
};

export const HEALTH_CATEGORIES = {
  missing: "사라진 원본",
  unavailable: "접근할 수 없는 원본",
  duplicate: "중복 후보",
  thumbnail: "없거나 해상도가 낮은 썸네일",
  untagged: "태그 없음",
  noPerson: "인물 미지정",
  damaged: "손상 의심",
  unbacked: "백업 사본 미확인",
} as const;

export type HealthCategory = keyof typeof HEALTH_CATEGORIES;
export type HealthIssue = { category: HealthCategory; detail: string };
export type HealthItem = { id: string; title: string; thumbnail: string | null; issues: HealthIssue[] };
export type HealthResult = {
  scanned: number;
  total: number;
  next: string | null;
  backup: "available" | "unconfigured" | "unavailable";
  items: HealthItem[];
};
