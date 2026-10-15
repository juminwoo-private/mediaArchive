"use client";

import { useSyncExternalStore } from "react";

/** CSS 미디어 쿼리 일치 여부. 서버 렌더링과 첫 하이드레이션에서는 false */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    onChange => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// 움직임 줄이기를 켠 사용자에게는 자동 미리보기를 틀지 않는다
export const MOTION_OK = "(prefers-reduced-motion: no-preference)";
// 마우스를 올려 미리보기를 볼 수 있는 기기 (터치 기기 제외)
export const HOVER_PREVIEW_OK = `(hover: hover) and ${MOTION_OK}`;
