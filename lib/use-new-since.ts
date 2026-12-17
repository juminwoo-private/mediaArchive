"use client";

import { useSyncExternalStore } from "react";
import { afterFirstPaint } from "@/lib/after-first-paint";

// 이번 방문(탭 세션)의 NEW 기준 시각. 새로고침해도 NEW 표시가 사라지지 않도록 세션 동안 고정한다.
const BASELINE_KEY = "media-new-baseline";
// 로그인하지 않았을 때만 쓰는 마지막 방문 시각(브라우저별)
const GUEST_LAST_VISIT_KEY = "media-last-visit";
export const GUEST_VISIT_OWNER = "guest";

interface Baseline {
  /** 사용자 id 또는 guest. 계정이 바뀌면 기준을 새로 받는다 */
  owner: string;
  since: number | null;
}

let current: Baseline | null = null;
let activeVisit: { owner: string } | null = null;
let pendingVisit: { cancel: () => void; flush: () => void } | null = null;
const listeners = new Set<() => void>();

function save(baseline: Baseline, persist = true) {
  current = baseline;
  if (persist) {
    try { sessionStorage.setItem(BASELINE_KEY, JSON.stringify(baseline)); } catch {}
  }
  listeners.forEach(listener => listener());
}

function savedBaseline(owner: string): Baseline | null {
  try {
    const saved: Baseline | null = JSON.parse(sessionStorage.getItem(BASELINE_KEY) ?? "null");
    return saved?.owner === owner ? saved : null;
  } catch {
    return null;
  }
}

/**
 * 앱을 열 때 한 번(Nav) 호출. 로그인 사용자는 서버에 방문을 기록하고(연속 방문·마지막 방문 시각, 모든 기기 공통),
 * 그 응답으로 NEW 기준을 정한다. 로그인하지 않았으면 이 브라우저에 저장한 시각을 쓴다.
 */
export function startVisit(userId: string | null, defer = false) {
  const owner = userId ?? GUEST_VISIT_OWNER;
  if (activeVisit?.owner === owner) {
    if (!defer) pendingVisit?.flush();
    return;
  }
  pendingVisit?.cancel();
  const visit = { owner };
  activeVisit = visit;
  const saved = savedBaseline(owner);
  if (saved) save(saved);
  else save({ owner, since: null }, false);

  if (!userId) {
    let since: number | null = null;
    try {
      since = Number(localStorage.getItem(GUEST_LAST_VISIT_KEY)) || null;
      localStorage.setItem(GUEST_LAST_VISIT_KEY, String(Date.now()));
    } catch {}
    if (!saved) save({ owner, since });
    return;
  }

  // 새로고침마다 방문을 기록하되(날짜가 바뀌어도 연속 방문이 이어지게), NEW 기준은 탭에서 처음 받은 값을 유지
  const record = () => {
    fetch("/api/visit", { method: "POST", keepalive: true })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (!saved && activeVisit === visit) save({ owner, since: data?.newSince ?? null }); })
      .catch(() => {});
  };
  if (!defer || typeof window === "undefined" || typeof document === "undefined" || document.hidden) {
    record();
    return;
  }

  const scheduled = afterFirstPaint(() => {
    cleanup();
    record();
  }, 0);
  const onVisibility = () => { if (document.hidden) scheduled.flush(); };
  function cleanup() {
    scheduled.cancel();
    window.removeEventListener("pagehide", scheduled.flush);
    document.removeEventListener("visibilitychange", onVisibility);
    pendingVisit = null;
  }
  pendingVisit = { cancel: cleanup, flush: scheduled.flush };
  window.addEventListener("pagehide", scheduled.flush);
  document.addEventListener("visibilitychange", onVisibility);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** 이 시각(ms)보다 늦게 추가된 영상이 NEW. 첫 방문이거나 아직 모르면 null(NEW 표시 없음) */
export function useNewSince(owner?: string): number | null {
  return useSyncExternalStore(subscribe, () => !owner || current?.owner === owner ? current?.since ?? null : null, () => null);
}
