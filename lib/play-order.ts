import type { QueueWindow, QueueWindowItem } from "@/lib/play-queue";

/**
 * 영상이 끝난 뒤 동작(재생 순서) — 내 파일(<video>) 플레이어와 유튜브 플레이어가 같은 설정을 쓴다.
 * 브라우저의 "player-prefs"(VideoPlayer의 다른 설정과 같은 칸)에 playMode로 기억한다.
 */
export type PlayMode = "off" | "sequential" | "repeat" | "shuffle";
export const PLAY_MODES: Record<PlayMode, string> = { off: "끝나면 멈춤", sequential: "순차 재생", repeat: "반복 재생", shuffle: "랜덤 재생" };
export const isPlayMode = (value: unknown): value is PlayMode => typeof value === "string" && Object.hasOwn(PLAY_MODES, value);

const PREFS_KEY = "player-prefs";
/** 예전 유튜브 플레이어가 따로 쓰던 칸. playMode를 저장한 적이 없을 때 한 번 읽고, 저장하면 지운다 */
const LEGACY_EXTERNAL_KEY = "media-archive-external-play-mode";

function readPrefs(): Record<string, unknown> {
  try {
    const value = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function loadPlayMode(): PlayMode {
  const prefs = readPrefs();
  if (isPlayMode(prefs.playMode)) return prefs.playMode;
  try {
    const legacy = localStorage.getItem(LEGACY_EXTERNAL_KEY);
    if (isPlayMode(legacy)) return legacy;
  } catch { /* 저장소를 못 쓰면 기본값 */ }
  // 예전 "자동 재생" 스위치(autoNext=false → 끝나면 멈춤)
  return prefs.autoNext === false ? "off" : "sequential";
}

export function savePlayMode(mode: PlayMode) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), playMode: mode }));
    localStorage.removeItem(LEGACY_EXTERNAL_KEY);
  } catch { /* 기억하지 못해도 이번 재생에는 적용된다 */ }
}

// 랜덤 재생: 이 탭에서 같은 목록의 이미 본 영상은 목록을 다 볼 때까지 다시 고르지 않는다
const playedKey = (listQuery: string) => `player-shuffle-played:${listQuery}`;
function readPlayed(listQuery: string): string[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(playedKey(listQuery)) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function writePlayed(listQuery: string, ids: string[]) {
  try { sessionStorage.setItem(playedKey(listQuery), JSON.stringify(ids.slice(-500))); } catch { /* 기억하지 못해도 랜덤 재생은 된다 */ }
}

/** 이 목록에서 본 영상으로 기억한다 */
export function markPlayed(listQuery: string, id: string) {
  const played = readPlayed(listQuery);
  if (!played.includes(id)) writePlayed(listQuery, [...played, id]);
}

/** 이미 본 영상으로 넘어가면 목록을 다 본 것이므로 기록을 새로 시작한다 (미리 골라 둔 영상으로 넘어갈 때) */
export function startShuffleRound(listQuery: string, currentId: string, nextId: string) {
  if (readPlayed(listQuery).includes(nextId)) writePlayed(listQuery, [currentId]);
}

/** 목록에서 이번 탭에서 아직 안 본 영상 하나를 무작위로 (지금 영상 제외). 다 봤으면 다시 섞는다 */
export function pickShuffleItem(
  items: readonly QueueWindowItem[],
  currentId: string,
  listQuery: string,
  options?: { persist?: boolean; extraPlayed?: ReadonlySet<string> },
): QueueWindowItem | null {
  const others = items.filter(item => item.id !== currentId);
  if (!others.length) return null;
  const played = new Set(readPlayed(listQuery));
  if (options?.extraPlayed) {
    for (const id of options.extraPlayed) played.add(id);
  }
  let pool = others.filter(item => !played.has(item.id));
  if (!pool.length) {
    if (options?.persist !== false) writePlayed(listQuery, [currentId]);
    pool = others;
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

/** 전체 목록이 아닌데 영상이 하나뿐인 목록 (영상 1개인 가수의 앨범 등). 작은 창에서 넘길 곳이 없어 전체 목록 기준으로 넘어간다 */
export function isSingleItemList(queue: { listQuery: string; items: readonly unknown[]; hasPrevBeyond?: boolean; hasNextBeyond?: boolean } | null | undefined): boolean {
  return Boolean(queue && queue.listQuery !== "" && queue.items.length === 1 && !queue.hasPrevBeyond && !queue.hasNextBeyond);
}

export type QueueStep = "next" | "prev" | "shuffle";

/**
 * 작은 창에서 넘어갈 영상 찾기: next = 목록의 다음(마지막이면 처음), prev = 이전(처음이면 마지막), shuffle = 이번 탭에서 안 본 영상 하나.
 * 목록에 영상이 하나뿐이면 전체 목록에서 찾는다. accept가 null을 돌려주는 항목(그 작은 창에서 못 트는 영상)은 건너뛴다.
 */
export async function findQueueStep<T>(listQuery: string, fromId: string, step: QueueStep, accept: (item: QueueWindowItem, queue: QueueWindow) => T | null): Promise<T | null> {
  let queue = await fetchPlayQueue({ listQuery, id: fromId });
  if (isSingleItemList(queue) || (listQuery !== "" && (!queue || !queue.items.some(item => item.id === fromId)))) {
    queue = await fetchPlayQueue({ listQuery: "", id: fromId });
  }
  const index = queue?.items.findIndex(item => item.id === fromId) ?? -1;
  if (!queue || index < 0) return null;
  const firstAccepted = (items: QueueWindowItem[], from: QueueWindow) => {
    for (const item of items) {
      const found = accept(item, from);
      if (found !== null) return found;
    }
    return null;
  };
  if (step === "shuffle") {
    const from = queue;
    const item = pickShuffleItem(from.items.filter(i => accept(i, from) !== null), fromId, from.listQuery);
    return item && accept(item, from);
  }
  const ahead = firstAccepted(step === "next" ? queue.items.slice(index + 1) : queue.items.slice(0, index).reverse(), queue);
  if (ahead !== null) return ahead;
  // 이 방향에 틀 영상이 없으면 (목록 끝이거나 남은 것을 못 틂) 반대쪽 끝부터 (81개 구간 밖이면 그 끝 구간을 다시 가져온다)
  const beyond = step === "next" ? queue.hasPrevBeyond : queue.hasNextBeyond;
  const wrapped = beyond ? await fetchPlayQueue({ listQuery: queue.listQuery, edge: step === "next" ? "start" : "end" }) : queue;
  if (!wrapped) return null;
  const others = wrapped.items.filter(item => item.id !== fromId);
  return firstAccepted(step === "next" ? others : others.reverse(), wrapped);
}

/** 재생 대기열(지금 영상 앞뒤 구간 또는 처음·끝 구간)을 서버에서 가져온다 */
export async function fetchPlayQueue(params: Record<string, string>): Promise<QueueWindow | null> {
  const res = await fetch(`/api/play-queue?${new URLSearchParams(params)}`, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return null;
  const queue: QueueWindow | null = await res.json().catch(() => null);
  return queue?.items?.length ? queue : null;
}
