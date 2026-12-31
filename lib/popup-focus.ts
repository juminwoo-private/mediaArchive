"use client";

import { useEffect, useState } from "react";

type Focusable = { isConnected: boolean; focus?: (options?: FocusOptions) => void };

/** 메뉴 안 화살표·Home·End 키로 옮겨 갈 항목 번호. 처리하지 않는 키면 null */
export function nextMenuIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % count;
  if (key === "ArrowUp") return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

/**
 * 팝업이 닫힌 뒤 포커스를 돌려줄 대상. 포커스가 갈 곳을 잃었을 때(body)만 연 버튼을 돌려주고,
 * 사용자가 다른 곳을 눌러 닫았으면 그 포커스를 빼앗지 않는다
 */
export function focusToRestore<T extends Focusable>(opener: T | null, active: unknown, body: unknown): T | null {
  if (!opener || opener === body || !opener.isConnected) return null;
  return active === null || active === body ? opener : null;
}

function currentFocus(): HTMLElement | null {
  return typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

/**
 * active가 켜져 있는 동안 연 버튼을 기억했다가, 꺼지면 그 버튼으로 키보드 포커스를 돌려준다.
 * 팝업 안의 autoFocus가 먼저 포커스를 가져가므로 연 버튼은 커밋 전(렌더 중)에 기억해 둔다
 */
export function useReturnFocus(active: boolean) {
  const [opener, setOpener] = useState<HTMLElement | null>(() => (active ? currentFocus() : null));
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setOpener(currentFocus());
  }

  useEffect(() => {
    if (!active) return;
    return () => {
      // 팝업 DOM이 먼저 사라져 포커스가 body로 빠진 뒤에 판단해야 하므로 한 프레임 미룬다
      requestAnimationFrame(() => {
        focusToRestore(opener, document.activeElement, document.body)?.focus({ preventScroll: true });
      });
    };
  }, [active, opener]);
}
