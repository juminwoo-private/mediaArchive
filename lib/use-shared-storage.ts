"use client";

import { useEffect, useState } from "react";

export const SHARED_STORAGE_EVENT = "media-archive:shared-storage-changed";

export function notifySharedStorageChanged(shared: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SHARED_STORAGE_EVENT, { detail: { shared } }));
}

/**
 * 다른 PC의 서버와 저장 폴더를 같이 쓰는 중인지 (설정 "다른 PC의 서버와 이 폴더를 같이 씀").
 * 영구 삭제·링크로 바꾸기 확인 창이 "파일은 지우지 않고 남깁니다"로 안내할 때 쓴다. 실제로 파일을 남기는 것은 서버가 정한다
 */
export function useSharedStorage(): boolean {
  const [shared, setShared] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/library/shared-storage", { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (!controller.signal.aborted) setShared(data?.shared === true); })
      .catch(() => {});
    const onChanged = (event: Event) => {
      const next = (event as CustomEvent<{ shared?: unknown }>).detail?.shared;
      if (typeof next === "boolean") setShared(next);
    };
    window.addEventListener(SHARED_STORAGE_EVENT, onChanged);
    return () => {
      controller.abort();
      window.removeEventListener(SHARED_STORAGE_EVENT, onChanged);
    };
  }, []);
  return shared;
}
