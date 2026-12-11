"use client";

import { useSyncExternalStore } from "react";

// 홈 목록 보기 방식(격자·목록·표), 격자 크기, 한 페이지 개수를 이 브라우저에 기억한다
const STORAGE_KEY = "media-library-view";

export const VIEW_MODES = [
  { value: "grid", label: "격자", icon: "layoutGrid" },
  { value: "list", label: "목록", icon: "layoutList" },
  { value: "table", label: "표", icon: "table" },
  { value: "binder", label: "바인더", icon: "photoCards" },
  { value: "mindmap", label: "마인드맵", icon: "mindmap" },
] as const;

export const GRID_SIZES = [
  { value: "small", label: "작게" },
  { value: "medium", label: "보통" },
  { value: "large", label: "크게" },
] as const;

export const PAGE_SIZES = [24, 48, 96] as const;

export interface LibraryView {
  mode: (typeof VIEW_MODES)[number]["value"];
  size: (typeof GRID_SIZES)[number]["value"];
  pageSize: (typeof PAGE_SIZES)[number];
}

const DEFAULT_VIEW: LibraryView = { mode: "grid", size: "medium", pageSize: 24 };

// 처음 읽을 때 저장값을 불러오고, 이후에는 메모리 값을 기준으로 한다 (저장소를 못 써도 이번 화면에서는 바뀌게)
let current: LibraryView | null = null;
const listeners = new Set<() => void>();

// 저장된 값 중 알 수 없는 값은 기본값으로 (옛 형식·손으로 고친 값 대비)
function sanitize(value: Partial<LibraryView>): LibraryView {
  return {
    mode: VIEW_MODES.some(m => m.value === value.mode) ? value.mode! : DEFAULT_VIEW.mode,
    size: GRID_SIZES.some(s => s.value === value.size) ? value.size! : DEFAULT_VIEW.size,
    pageSize: PAGE_SIZES.includes(value.pageSize as LibraryView["pageSize"]) ? value.pageSize! : DEFAULT_VIEW.pageSize,
  };
}

function read(): LibraryView {
  if (!current) {
    try { current = sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")); } catch { current = DEFAULT_VIEW; }
  }
  return current;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useLibraryView() {
  const view = useSyncExternalStore(subscribe, read, () => DEFAULT_VIEW);
  const update = (change: Partial<LibraryView>) => {
    current = { ...read(), ...change };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch {}
    listeners.forEach(listener => listener());
  };
  return { view, update };
}
