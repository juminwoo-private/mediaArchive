"use client";

import { useSyncExternalStore } from "react";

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

export function useSavedFilters() {
  const list = useSyncExternalStore(subscribe, read, () => NONE);
  return {
    list,
    /** 같은 이름이 있으면 덮어쓰고 맨 앞으로 */
    save: (name: string, query: string) =>
      write([{ name, query }, ...read().filter(f => f.name !== name)].slice(0, MAX_SAVED)),
    remove: (name: string) => write(read().filter(f => f.name !== name)),
  };
}
