"use client";

import { useCallback, useSyncExternalStore } from "react";
import { afterFirstPaint } from "@/lib/after-first-paint";
import type { DownloadStorageStatus } from "@/lib/media-storage";
import type { DownloadStage } from "@/lib/downloader";

export interface DownloadJobView {
  id: string;
  url: string;
  quality: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELED";
  stage?: DownloadStage | null;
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

export type DownloadsMode = "full" | "summary";

interface DownloadsPayload {
  jobs?: DownloadJobView[];
  active: number;
  paused?: boolean;
  storageProblem?: string | null;
  storage?: DownloadStorageStatus | null;
  summary?: boolean;
}

// 진행 중인 작업이 있으면 자주, 유휴 상태에서는 15s → 30s → 60s로 점진적으로 주기를 늘린다
const ACTIVE_POLL_MS = 1500;
const IDLE_POLL_STEPS_MS = [15_000, 30_000, 60_000] as const;
const SUMMARY_STORAGE_POLL_MS = 60_000;

/*
 * 다운로드 대기열 상태를 화면 여러 곳(메뉴 배지, 영상 추가 화면, 다운로드 화면)이 함께 쓰도록
 * 모듈 하나에서 한 번만 주기적으로 불러온다.
 */
const EMPTY_STATE: DownloadsState = { jobs: [], active: 0, paused: false, storageProblem: null, storage: null, loaded: false };
let state = EMPTY_STATE;
let fullState = EMPTY_STATE;
const listeners = new Map<() => void, DownloadsMode>();
let timer: ReturnType<typeof setTimeout> | null = null;
let initialRefresh: ReturnType<typeof afterFirstPaint> | null = null;
let inflight: Promise<void> | null = null;
let inflightFull = false;
let upgradeToFull = false;
let doneListeners: ((job: DownloadJobView) => void)[] = [];
let idleStep = 0;
let lastStorageRequestAt: number | null = null;

function hasFullSubscriber() {
  for (const mode of listeners.values()) {
    if (mode === "full") return true;
  }
  return false;
}

function emit() {
  listeners.forEach((_, l) => l());
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (listeners.size === 0 || (typeof document !== "undefined" && document.hidden)) return;
  const activeRunning = state.active > 0 && !state.storageProblem;
  const delay = activeRunning
    ? ACTIVE_POLL_MS
    : IDLE_POLL_STEPS_MS[Math.min(Math.max(0, idleStep - 1), IDLE_POLL_STEPS_MS.length - 1)];
  // 유휴 배지도 1분마다 저장소 경고를 확인한다. 대기열 조회 주기가 더 길어지면 이 시각에 맞춘다.
  const storageDelay = !hasFullSubscriber() && state.active === 0 && lastStorageRequestAt !== null
    ? Math.max(ACTIVE_POLL_MS, SUMMARY_STORAGE_POLL_MS - (Date.now() - lastStorageRequestAt))
    : delay;
  timer = setTimeout(() => { void fetchDownloads(false); }, Math.min(delay, storageDelay));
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
    idleStep = 0;
    void fetchDownloads(hasFullSubscriber());
  }
}

function cancelInitialRefresh() {
  initialRefresh?.cancel();
  initialRefresh = null;
}

function fetchDownloads(forceFull: boolean): Promise<void> {
  cancelInitialRefresh();
  if (forceFull) idleStep = 0;
  const requestFull = forceFull || hasFullSubscriber() || state.active > 0;
  if (inflight) {
    if (requestFull && !inflightFull) upgradeToFull = true;
    return inflight;
  }

  if (timer) clearTimeout(timer);
  timer = null;
  inflightFull = requestFull;
  upgradeToFull = false;
  // 첫 요약은 빠르게 반환하고 다음 폴링부터 필요한 주기에만 저장소를 요청한다.
  const requestStorage = !requestFull && state.loaded && (lastStorageRequestAt === null || Date.now() - lastStorageRequestAt >= SUMMARY_STORAGE_POLL_MS);
  const endpoint = requestFull ? "/api/downloads" : `/api/downloads?summary=1${requestStorage ? "&storage=1" : ""}`;
  if (requestFull || requestStorage) lastStorageRequestAt = Date.now();

  inflight = fetch(endpoint, { cache: "no-store" })
    .then(res => (res.ok ? res.json().catch(() => null) : null))
    .then((data: DownloadsPayload | null) => {
      if (!data) return;
      const hasJobs = Array.isArray(data.jobs);
      const nextJobs = Array.isArray(data.jobs) ? data.jobs : state.jobs;
      const nextStorage = "storage" in data ? (data.storage ?? null) : state.storage;

      if (hasJobs) {
        // 방금 끝난 작업을 알려 화면이 새 영상을 반영할 수 있게 한다
        const before = new Map(state.jobs.map(j => [j.id, j.status]));
        nextJobs
          .filter(j => j.status === "DONE" && (before.get(j.id) === "RUNNING" || before.get(j.id) === "QUEUED"))
          .forEach(j => doneListeners.forEach(l => l(j)));
      } else if (data.active > 0) {
        // 다른 기기/탭에서 시작한 작업이 감지되면 상세 목록을 즉시 동기화한다
        upgradeToFull = true;
      }

      if (data.active > 0 && !data.storageProblem) {
        idleStep = 0;
      } else {
        idleStep = Math.min(IDLE_POLL_STEPS_MS.length, idleStep + 1);
      }

      state = {
        jobs: nextJobs,
        active: data.active,
        paused: Boolean(data.paused),
        storageProblem: data.storageProblem ?? null,
        storage: nextStorage,
        loaded: true,
      };
      fullState = hasJobs || fullState.loaded ? state : { ...state, loaded: false };
      emit();
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      if (!requestFull && upgradeToFull) {
        return fetchDownloads(true);
      }
      schedule();
    });
  return inflight;
}

/** 지금 바로 대기열을 다시 불러온다 (작업 추가·취소 직후 등) */
export function refreshDownloads(): Promise<void> {
  return fetchDownloads(true);
}

function subscribe(listener: () => void, deferInitial: boolean, mode: DownloadsMode) {
  const hadFull = hasFullSubscriber();
  listeners.set(listener, mode);
  if (listeners.size === 1) {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof document === "undefined" || !document.hidden) {
      if (deferInitial && !state.loaded && !inflight) {
        initialRefresh = afterFirstPaint(() => { void fetchDownloads(mode === "full"); }, 240);
      } else {
        void fetchDownloads(mode === "full");
      }
    }
  } else if (!deferInitial && initialRefresh) {
    void fetchDownloads(mode === "full" || hasFullSubscriber());
  } else if (mode === "full" && (!hadFull || !fullState.loaded)) {
    void fetchDownloads(true);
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
const getFullSnapshot = () => fullState;
const getServerSnapshot = () => EMPTY_STATE;

/** 로그인 사용자에게만 대기열을 불러온다 (enabled=false면 빈 상태) */
export function useDownloads(enabled = true, deferInitial = false, mode: DownloadsMode = "full"): DownloadsState {
  const sub = useCallback((l: () => void) => (enabled ? subscribe(l, deferInitial, mode) : noopSubscribe()), [enabled, deferInitial, mode]);
  const snapshot = useSyncExternalStore(sub, mode === "full" ? getFullSnapshot : getSnapshot, getServerSnapshot);
  return enabled ? snapshot : EMPTY_STATE;
}

/** 다운로드가 완료될 때마다 호출 (구독 해제 함수 반환) */
export function onDownloadDone(listener: (job: DownloadJobView) => void): () => void {
  doneListeners.push(listener);
  return () => { doneListeners = doneListeners.filter(l => l !== listener); };
}
