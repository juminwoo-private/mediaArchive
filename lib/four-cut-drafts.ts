export type FourCutFrameStyle = "cherry" | "y2k" | "film" | "toploader";

export interface FourCutShotDraft {
  id: number;
  dataUrl: string;
  timeSec: number;
}

export interface FourCutStickerDraft {
  id: number;
  text: string;
  nx: number;
  ny: number;
  size: number;
  rot: number;
}

export interface FourCutDraft {
  mediaId: string;
  shots: FourCutShotDraft[];
  frame: FourCutFrameStyle;
  caption: string;
  showTime: boolean;
  showStickers: boolean;
  decoStickers: FourCutStickerDraft[];
  updatedAt: number;
}

const DB_NAME = "media-archive-four-cut-v1";
const STORE_NAME = "drafts";
export const MAX_SAVED_DRAFTS = 30;
const VALID_FRAMES = new Set<FourCutFrameStyle>(["cherry", "y2k", "film", "toploader"]);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/** IndexedDB에서 읽은 4컷 임시저장 데이터를 안전하게 검증·정규화한다. */
export function sanitizeFourCutDraft(raw: unknown): FourCutDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.mediaId !== "string" || !obj.mediaId.trim()) return null;

  const rawShots = Array.isArray(obj.shots) ? obj.shots : [];
  const shots: FourCutShotDraft[] = [];
  for (const item of rawShots) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.dataUrl !== "string" || !s.dataUrl.startsWith("data:image/")) continue;
    const id = Number.isInteger(s.id) && Number(s.id) > 0 ? Number(s.id) : shots.length + 1;
    const timeSec = clampNumber(s.timeSec, 0, 86400 * 10, 0);
    shots.push({ id, dataUrl: s.dataUrl, timeSec });
    if (shots.length >= 4) break;
  }
  if (shots.length === 0) return null;

  const frame = typeof obj.frame === "string" && VALID_FRAMES.has(obj.frame as FourCutFrameStyle)
    ? (obj.frame as FourCutFrameStyle)
    : "cherry";
  const caption = typeof obj.caption === "string" ? obj.caption.slice(0, 80) : "";
  const showTime = typeof obj.showTime === "boolean" ? obj.showTime : true;
  const showStickers = typeof obj.showStickers === "boolean" ? obj.showStickers : true;

  const rawStickers = Array.isArray(obj.decoStickers) ? obj.decoStickers : [];
  const decoStickers: FourCutStickerDraft[] = [];
  for (const item of rawStickers) {
    if (!item || typeof item !== "object") continue;
    const st = item as Record<string, unknown>;
    if (typeof st.text !== "string" || !st.text.trim()) continue;
    const id = Number.isInteger(st.id) && Number(st.id) > 0 ? Number(st.id) : decoStickers.length + 10;
    decoStickers.push({
      id,
      text: st.text.slice(0, 16),
      nx: clampNumber(st.nx, 0.04, 0.96, 0.5),
      ny: clampNumber(st.ny, 0.04, 0.96, 0.5),
      size: clampNumber(st.size, 18, 60, 32),
      rot: clampNumber(st.rot, -180, 180, 0),
    });
    if (decoStickers.length >= 30) break;
  }

  return {
    mediaId: obj.mediaId,
    shots,
    frame,
    caption,
    showTime,
    showStickers,
    decoStickers,
    updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : Date.now(),
  };
}

/** 저장 한도를 초과한 오래된 임시저장 목록의 mediaId를 고른다. */
export function pickDraftKeysToPrune(
  entries: readonly { mediaId: string; updatedAt: number }[],
  max = MAX_SAVED_DRAFTS,
): string[] {
  if (entries.length <= max) return [];
  const sorted = [...entries].sort((a, b) => b.updatedAt - a.updatedAt);
  return sorted.slice(Math.max(0, max)).map(e => e.mediaId);
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "mediaId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadFourCutDraft(mediaId: string): Promise<FourCutDraft | null> {
  const db = await openDraftDb();
  if (!db) return null;
  try {
    return await new Promise<FourCutDraft | null>(resolve => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(mediaId);
      req.onsuccess = () => resolve(sanitizeFourCutDraft(req.result));
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function saveFourCutDraft(draft: FourCutDraft): Promise<void> {
  const clean = sanitizeFourCutDraft(draft);
  if (!clean) return;
  const db = await openDraftDb();
  if (!db) return;
  try {
    await new Promise<void>(resolve => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(clean);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const rows = Array.isArray(allReq.result) ? allReq.result : [];
        const pruneIds = pickDraftKeysToPrune(
          rows
            .filter((r): r is { mediaId: string; updatedAt: number } => Boolean(r && typeof r.mediaId === "string"))
            .map(r => ({ mediaId: r.mediaId, updatedAt: Number(r.updatedAt) || 0 })),
          MAX_SAVED_DRAFTS,
        );
        for (const id of pruneIds) store.delete(id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // IndexedDB 쓰기 불가 환경(시크릿 브라우징 제한 등)에서도 스튜디오 기능은 유지
  } finally {
    db.close();
  }
}

export async function deleteFourCutDraft(mediaId: string): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  try {
    await new Promise<void>(resolve => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore cleanup failure
  } finally {
    db.close();
  }
}
