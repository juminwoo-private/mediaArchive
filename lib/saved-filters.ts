"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";

// 홈에서 자주 쓰는 검색·필터·정렬 조합을 이름 붙여 이 브라우저에 저장한다 (기기마다 따로)
const STORAGE_KEY = "media-saved-filters";
const MAX_SAVED = 12;

export interface SavedFilter {
  name: string;
  /** toLibraryQuery()로 만든 쿼리스트링 ("?q=...") */
  query: string;
}

const NONE: SavedFilter[] = [];
let cache: { raw: string | null; list: SavedFilter[] } = { raw: null, list: NONE };
const listeners = new Set<() => void>();

const isSavedFilter = (value: unknown): value is SavedFilter =>
  typeof value === "object" && value !== null &&
  typeof (value as SavedFilter).name === "string" && typeof (value as SavedFilter).query === "string";

// 저장 값이 바뀌었을 때만 새 배열을 만들어 useSyncExternalStore가 불필요하게 다시 그리지 않게 한다
function read(): SavedFilter[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch {}
  if (raw !== cache.raw) {
    let list: SavedFilter[] = NONE;
    try {
      const parsed: unknown = JSON.parse(raw ?? "[]");
      if (Array.isArray(parsed)) list = parsed.filter(isSavedFilter);
    } catch {}
    cache = { raw, list };
  }
  return cache.list;
}

function write(list: SavedFilter[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch {}
  listeners.forEach(listener => listener());
}

// 다른 탭에서 바꾼 것도 반영
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) listener(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export function useSavedFilters(enabled = true) {
  const local = useSyncExternalStore(subscribe, read, () => NONE);
  const session = useSession(); const toast = useToast();
  const [remote, setRemote] = useState<{ userId: string; list: SavedFilter[] }>({ userId: "", list: NONE });
  useEffect(() => {
    if (!enabled || !session?.id) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const res = await fetch("/api/library/views", { cache: "no-store", signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        if (!controller.signal.aborted) setRemote({ userId: session.id, list: data.views });
      } catch {}
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, session?.id]);
  const send = async (method: string, body: unknown): Promise<boolean> => {
    if (!session?.id) return false;
    try {
      const res = await fetch("/api/library/views", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || "조건 동기화 실패");
      setRemote({ userId: session.id, list: data.views });
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : "조건 동기화 실패", "error");
      return false;
    }
  };
  const list = session ? (remote.userId === session.id ? remote.list : NONE) : local;
  return {
    list,
    hasLocal: local.length > 0,
    importLocal: () => {
      void (async () => {
        const snapshot = read();
        const remaining: SavedFilter[] = [];
        let imported = 0;
        for (const item of snapshot) {
          if (await send("POST", item)) imported++;
          else remaining.push(item);
        }
        if (imported > 0) {
          write(remaining);
          toast(
            remaining.length === 0
              ? "이 기기의 조건을 계정에 저장했습니다"
              : `${imported}개 조건을 저장했고 ${remaining.length}개는 실패해 기기에 남겨 두었습니다`,
            remaining.length === 0 ? "success" : "info",
          );
        }
      })();
    },
    /** 같은 이름이 있으면 덮어쓰고 맨 앞으로 */
    save: (name: string, query: string) =>
      session ? void send("POST", { name, query }) : write([{ name, query }, ...read().filter(f => f.name !== name)].slice(0, MAX_SAVED)),
    remove: (name: string) => session ? void send("DELETE", { name }) : write(read().filter(f => f.name !== name)),
  };
}
