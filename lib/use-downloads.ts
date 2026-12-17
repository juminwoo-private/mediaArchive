"use client";

import { useCallback, useSyncExternalStore } from "react";
import { afterFirstPaint } from "@/lib/after-first-paint";
import type { DownloadStorageStatus } from "@/lib/media-storage";

export interface DownloadJobView {
  id: string;
  url: string;
  quality: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELED";
  progress: number;
  totalBytes: number | null;
  title: string | null;
  thumbnailUrl: string | null;
  error: string | null;
  mediaId: string | null;
  createdAt: string;
}

interface DownloadsState {
  jobs: DownloadJobView[];
  active: number;
  /** 대기열 일시정지 (지금 받는 작업만 마저 받는다) */
  paused: boolean;
  /** 저장소 때문에 기다리는 이유 */
  storageProblem: string | null;
  storage: DownloadStorageStatus | null;
  loaded: boolean;
}

// 진행 중인 작업이 있으면 자주, 없으면 드물게 확인한다
const ACTIVE_POLL_MS = 1500;
const IDLE_POLL_MS = 15_000;

/*
 * 다운로드 대기열 상태를 화면 여러 곳(메뉴 배지, 영상 추가 화면, 다운로드 화면)이 함께 쓰도록
 * 모듈 하나에서 한 번만 주기적으로 불러온다.
 */
const EMPTY_STATE: DownloadsState = { jobs: [], active: 0, paused: false, storageProblem: null, storage: null, loaded: false };
let state = EMPTY_STATE;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let initialRefresh: ReturnType<typeof afterFirstPaint> | null = null;
let inflight: Promise<void> | null = null;
let doneListeners: ((job: DownloadJobView) => void)[] = [];

function emit() {
  listeners.forEach(l => l());
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (listeners.size === 0 || (typeof document !== "undefined" && document.hidden)) return;
  timer = setTimeout(() => { void refreshDownloads(); }, state.active > 0 && !state.storageProblem ? ACTIVE_POLL_MS : IDLE_POLL_MS);
}

function handleVisibilityChange() {
  if (typeof document === "undefined") return;
  if (document.hidden) {
    cancelInitialRefresh();
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  } else if (listeners.size > 0) {
    void refreshDownloads();
  }
}

function cancelInitialRefresh() {
  initialRefresh?.cancel();
  initialRefresh = null;
}

/** 지금 바로 대기열을 다시 불러온다 (작업 추가·취소 직후 등) */
export function refreshDownloads(): Promise<void> {
  cancelInitialRefresh();
  inflight ??= fetch("/api/downloads", { cache: "no-store" })
    .then(res => (res.ok ? res.json().catch(() => null) : null))
    .then((data: Omit<DownloadsState, "loaded"> | null) => {
      if (!data) return;
      // 방금 끝난 작업을 알려 화면이 새 영상을 반영할 수 있게 한다
      const before = new Map(state.jobs.map(j => [j.id, j.status]));
      data.jobs
        .filter(j => j.status === "DONE" && (before.get(j.id) === "RUNNING" || before.get(j.id) === "QUEUED"))
        .forEach(j => doneListeners.forEach(l => l(j)));
      state = { ...data, storage: data.storage ?? null, loaded: true };
      emit();
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      schedule();
    });
  return inflight;
}

function subscribe(listener: () => void, deferInitial: boolean) {
  listeners.add(listener);
  if (listeners.size === 1) {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof document === "undefined" || !document.hidden) {
      if (deferInitial && !state.loaded && !inflight) {
        initialRefresh = afterFirstPaint(() => { void refreshDownloads(); }, 240);
      } else {
        void refreshDownloads();
      }
    }
  } else if (!deferInitial && initialRefresh) {
    void refreshDownloads();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      cancelInitialRefresh();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    }
  };
}

const noopSubscribe = () => () => {};
const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY_STATE;

/** 로그인 사용자에게만 대기열을 불러온다 (enabled=false면 빈 상태) */
export function useDownloads(enabled = true, deferInitial = false): DownloadsState {
  const sub = useCallback((l: () => void) => (enabled ? subscribe(l, deferInitial) : noopSubscribe()), [enabled, deferInitial]);
  const snapshot = useSyncExternalStore(sub, getSnapshot, getServerSnapshot);
  return enabled ? snapshot : EMPTY_STATE;
}

/** 다운로드가 완료될 때마다 호출 (구독 해제 함수 반환) */
export function onDownloadDone(listener: (job: DownloadJobView) => void): () => void {
  doneListeners.push(listener);
  return () => { doneListeners = doneListeners.filter(l => l !== listener); };
}
