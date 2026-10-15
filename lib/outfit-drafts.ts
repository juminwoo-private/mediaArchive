import type { OutfitFields } from "@/lib/outfits-shared";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const key = (userId: string, mediaId: string) => `outfit-drafts:${userId}:${mediaId}`;
export function readOutfitDrafts(store: Store, userId: string, mediaId: string): Record<string, OutfitFields> {
  try { const parsed = JSON.parse(store.getItem(key(userId, mediaId)) || "{}"); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}; return Object.fromEntries(Object.entries(parsed).filter(([id, value]) => id.length <= 100 && value && typeof value === "object" && typeof (value as OutfitFields).description === "string")) as Record<string, OutfitFields>; } catch { return {}; }
}
export function writeOutfitDrafts(store: Store, userId: string, mediaId: string, drafts: Record<string, OutfitFields>) {
  const raw = JSON.stringify(drafts); if (raw.length > 1_000_000) throw new Error("착장 임시 저장 공간이 부족합니다. 편집한 내용을 먼저 저장하세요.");
  store.setItem(key(userId, mediaId), raw);
}
