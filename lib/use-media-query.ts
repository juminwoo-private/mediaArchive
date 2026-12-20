"use client";

import { useCallback, useSyncExternalStore } from "react";

interface CachedQuery {
  mql: MediaQueryList;
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => boolean;
}

const queryCache = new Map<string, CachedQuery>();

function getCachedQuery(query: string): CachedQuery {
  let entry = queryCache.get(query);
  if (!entry) {
    const mql = window.matchMedia(query);
    const listeners = new Set<() => void>();
    const onChange = () => {
      for (const listener of listeners) listener();
    };
    entry = {
      mql,
      subscribe(listener: () => void) {
        if (listeners.size === 0) mql.addEventListener("change", onChange);
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) mql.removeEventListener("change", onChange);
        };
      },
      getSnapshot: () => mql.matches,
    };
    queryCache.set(query, entry);
  }
  return entry;
}

const subscribeNoop = () => () => {};
const getServerSnapshot = () => false;

/** CSS 미디어 쿼리 일치 여부. 서버 렌더링과 첫 하이드레이션에서는 false */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => (typeof window === "undefined" ? subscribeNoop() : getCachedQuery(query).subscribe(onChange)),
    [query],
  );
  const getSnapshot = useCallback(
    () => (typeof window === "undefined" ? false : getCachedQuery(query).getSnapshot()),
    [query],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// 움직임 줄이기를 켠 사용자에게는 자동 미리보기를 틀지 않는다
export const MOTION_OK = "(prefers-reduced-motion: no-preference)";
// 마우스를 올려 미리보기를 볼 수 있는 기기 (터치 기기 제외)
export const HOVER_PREVIEW_OK = `(hover: hover) and ${MOTION_OK}`;
// 휴대폰 폭 (CSS의 @media (max-width: 640px)와 같은 기준)
export const PHONE_WIDTH = "(max-width: 640px)";
