"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import type { VideoPlayerProps } from "@/components/VideoPlayer";
import type { ExternalMediaPlayerProps } from "@/components/ExternalMediaPlayer";
import { getExternalPlaybackInfo } from "@/lib/external-media";
import type { QueueWindowItem } from "@/lib/play-queue";
import { findQueueStep, type QueueStep } from "@/lib/play-order";
import { changeInstantQueue, instantQueueOwner, useInstantQueue } from "@/lib/use-instant-queue";
import { createSleepTimerSession } from "@/lib/sleep-timer";

function PlayerLoading() {
  return <div className="video-frame" style={{ aspectRatio: "16 / 9" }} role="status">
    <span className="sr-only">플레이어를 불러오는 중…</span>
  </div>;
}

const VideoPlayer = dynamic(() => import("@/components/VideoPlayer"), { loading: PlayerLoading });
const ExternalMediaPlayer = dynamic(() => import("@/components/ExternalMediaPlayer"), { loading: PlayerLoading });

/** 공통 플레이어에 올리는 영상: 내 파일·직링크(<video>) 또는 유튜브 링크 */
type PlayerEntry =
  | { kind: "local"; props: VideoPlayerProps }
  | { kind: "youtube"; props: ExternalMediaPlayerProps };
type MiniQueue = NonNullable<VideoPlayerProps["queue"]>;

/** 작은 창에서 다음 영상으로 넘어갈 때 대기열 항목 하나로 플레이어를 만든다. 외부 사이트 페이지는 여기서 틀 수 없어 null */
function miniEntryFor(item: QueueWindowItem, queue: MiniQueue, trackProgress?: boolean): PlayerEntry | null {
  if (item.externalKind === "external-page") return null;
  if (item.externalKind === "youtube") {
    const playback = getExternalPlaybackInfo(item.youtubeUrl);
    if (playback?.kind !== "youtube") return null;
    return { kind: "youtube", props: { mediaId: item.id, title: item.title, playback, poster: item.poster, autoPlay: true, trackProgress, listQuery: queue.listQuery, queueOnly: true } };
  }
  return {
    kind: "local",
    props: { mediaId: item.id, title: item.title, src: item.directUrl ?? `/api/stream?id=${encodeURIComponent(item.id)}&type=video`, poster: item.poster, queue, trackProgress, isLocalVideo: !item.directUrl, queueOnly: true },
  };
}

type Slot = { anchor: HTMLDivElement; setHeight: (height: number) => void };
type Register = (entry: PlayerEntry, slot: Slot) => () => void;
interface PlayerContextValue {
  minimize: () => void;
  togglePip: () => boolean;
  pipActive: boolean;
  enterFullscreen: () => boolean;
  register: Register;
  updateEntry: (entry: PlayerEntry) => void;
  clear: (mediaIds?: readonly string[]) => ((convertedIds?: readonly string[]) => void) | undefined;
  minimizedId: string | null;
  restoreMini: (reopen?: PlayerEntry) => boolean;
}
const PlayerContext = createContext<PlayerContextValue | null>(null);
type Playback = { id: string; listQuery?: string; playing: boolean };
const PlaybackContext = createContext<Playback | null>(null);

export function useCurrentPlayback() {
  return useContext(PlaybackContext);
}

export function usePlayerPip() {
  return useContext(PlayerContext)?.togglePip;
}

export function usePlayerDisplay() {
  const player = useContext(PlayerContext);
  return { pipActive: player?.pipActive ?? false, enterFullscreen: player?.enterFullscreen };
}

export function useMinimizePlayer() {
  return useContext(PlayerContext)?.minimize;
}

export function useClearPersistentPlayer() {
  return useContext(PlayerContext)?.clear ?? null;
}

/** 페이지 전환 시 플레이어의 DOM을 유지하고, 원래 자리 또는 작은 창에 표시한다. */
export function PersistentPlayerProvider({ children }: { children: React.ReactNode }) {
  const [sleepTimer] = useState(createSleepTimerSession);
  const [entry, setEntry] = useState<PlayerEntry | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [generation, setGeneration] = useState(0);
  const [minimizedId, setMinimizedId] = useState<string | null>(null);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const activeId = useRef<string | null>(null);
  const initialId = useRef<string | null>(null);
  const entryRef = useRef<PlayerEntry | null>(null);
  const restoreVersion = useRef(0);
  // 음성만 듣는 플레이어를 그 영상의 재생 화면이 이어받으면, 소리가 끊기지 않게 <VideoPlayer>의 key를 그대로 둔다.
  // 화면이 늦게 열리는 사이 다음 곡으로 또 넘어갈 수 있어, 여는 중인 화면을 모두 기억한다 (먼저 열린 화면도 이어받고 듣는 곡 화면으로 다시 옮긴다)
  const handoffIds = useRef(new Set<string>());
  const [adopted, setAdopted] = useState<{ id: string; key: string } | null>(null);
  const playerKeyRef = useRef("");
  const slotRef = useRef<Slot | null>(null);
  const minimizedSlotRef = useRef<Slot | null>(null);
  useLayoutEffect(() => {
    entryRef.current = entry;
    slotRef.current = slot;
  });
  const host = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const user = useSession();
  const owner = instantQueueOwner(user);
  const { items: pendingQueue } = useInstantQueue(owner);
  const takeQueuedNext = useCallback((fromId: string, itemId?: string) => {
    const item = pendingQueue.find(candidate => itemId ? candidate.id === itemId : candidate.id !== fromId && candidate.externalKind !== "external-page");
    if (!owner || !item) return undefined;
    let next: QueueWindowItem | undefined;
    changeInstantQueue(owner, ids => {
      if (!ids.includes(item.id)) return ids;
      next = item;
      return ids.filter(id => id !== item.id && id !== fromId);
    });
    return next;
  }, [owner, pendingQueue]);
  // 재생 화면을 떠나면 여는 중이던 화면도 없다
  useLayoutEffect(() => { if (!pathname.startsWith("/play")) handoffIds.current.clear(); }, [pathname]);
  const comparing = pathname === "/compare";
  useLayoutEffect(() => { if (comparing) restoreVersion.current++; }, [comparing]);
  const [wasComparing, setWasComparing] = useState(comparing);
  // Clear on route entry, during the same render that removes the video. Keeping
  // the old props would autoplay the mini player when leaving comparison.
  if (wasComparing !== comparing) {
    setWasComparing(comparing);
    if (comparing) {
      setEntry(null);
      setSlot(null);
      setPlayback(null);
    }
  }
  const register = useCallback<Register>((next, nextSlot) => {
    restoreVersion.current++;
    const nextId = next.props.mediaId;
    const adopts = handoffIds.current.has(nextId) && initialId.current !== nextId
      && next.kind === "local" && entryRef.current?.kind === "local" && next.props.startAt === undefined;
    if (!adopts || activeId.current === nextId) handoffIds.current.clear();
    if (adopts) {
      setAdopted({ id: nextId, key: playerKeyRef.current });
      // 이어받은 key와 겹치지 않게 다음부터 만드는 플레이어는 새 번호를 쓴다
      setGeneration(value => value + 1);
    } else if (initialId.current && (initialId.current !== nextId || activeId.current !== nextId)) {
      window.dispatchEvent(new Event("persistent-player-switch"));
    }
    if (!adopts && initialId.current === nextId && (next.props.startAt !== undefined || (activeId.current && activeId.current !== nextId))) {
      setGeneration(value => value + 1);
      setAdopted(null);
    }
    initialId.current = nextId;
    setEntry(next);
    setSlot(nextSlot);
    setMinimizedId(null);
    minimizedSlotRef.current = null;
    return () => {
      setSlot(current => current === nextSlot ? null : current);
      if (minimizedSlotRef.current === nextSlot) {
        minimizedSlotRef.current = null;
        setMinimizedId(null);
      }
    };
  }, []);
  const updateEntry = useCallback((next: PlayerEntry) => {
    setEntry(current => (current && current.kind === next.kind && current.props.mediaId === next.props.mediaId ? next : current));
  }, []);
  const clear = useCallback((mediaIds?: readonly string[]) => {
    const prevEntry = entryRef.current;
    const currentId = activeId.current ?? prevEntry?.props.mediaId;
    // 파일을 잡고 있는 <video>만 내린다 (유튜브 작은 창은 파일과 상관없어 그대로 둔다)
    if (!prevEntry || prevEntry.kind === "youtube" || !currentId || (mediaIds && !mediaIds.includes(currentId))) return;
    const version = ++restoreVersion.current;
    const prevSlot = slotRef.current;
    initialId.current = null;
    activeId.current = null;
    setEntry(null);
    setSlot(null);
    setPlayback(null);
    return (convertedIds?: readonly string[]) => {
      if (version !== restoreVersion.current || convertedIds?.includes(currentId)) return;
      restoreVersion.current++;
      initialId.current = prevEntry.props.mediaId;
      setEntry(prevEntry);
      setSlot(prevSlot && document.contains(prevSlot.anchor) ? prevSlot : null);
      setGeneration(value => value + 1);
    };
  }, []);
  const minimize = useCallback(() => {
    if (!slotRef.current || !entryRef.current) return;
    minimizedSlotRef.current = slotRef.current;
    setMinimizedId(entryRef.current.props.mediaId);
    setSlot(null);
  }, []);
  const restoreMini = useCallback((reopen?: PlayerEntry) => {
    const previous = minimizedSlotRef.current;
    if (!previous || !document.contains(previous.anchor)) return false;
    if (!reopen && entryRef.current?.props.mediaId !== minimizedId) return false;
    if (reopen && entryRef.current?.props.mediaId !== reopen.props.mediaId) {
      window.dispatchEvent(new Event("persistent-player-switch"));
      initialId.current = reopen.props.mediaId;
      setEntry(reopen);
    }
    minimizedSlotRef.current = null;
    setMinimizedId(null);
    setSlot(previous);
    return true;
  }, [minimizedId]);
  const pipAction = useRef<(() => void) | null>(null);
  const [pipActive, setPipActive] = useState(false);
  const registerPip = useCallback((action: (() => void) | null, active = false) => {
    pipAction.current = action;
    setPipActive(active);
  }, []);
  const fullscreenAction = useRef<(() => void) | null>(null);
  const registerFullscreen = useCallback((action: (() => void) | null) => {
    fullscreenAction.current = action;
  }, []);
  const enterFullscreen = useCallback(() => {
    if (!slotRef.current || !fullscreenAction.current) return false;
    fullscreenAction.current();
    return true;
  }, []);
  const togglePip = useCallback(() => {
    if (!slotRef.current || !pipAction.current) return false;
    pipAction.current();
    return true;
  }, []);
  const contextValue = useMemo<PlayerContextValue>(() => ({
    register, updateEntry, clear, minimizedId, restoreMini, minimize, togglePip, pipActive, enterFullscreen,
  }), [register, updateEntry, clear, minimizedId, restoreMini, minimize, togglePip, pipActive, enterFullscreen]);
  const updatePlayback = useCallback((id: string, playing: boolean, listQuery?: string) => {
    activeId.current = id;
    setPlayback({ id, playing, listQuery });
  }, []);
  const handoff = useCallback((id: string) => { handoffIds.current.add(id); }, []);
  const closeMini = useCallback(() => { restoreVersion.current++; setEntry(null); }, []);

  /** 작은 창에서 보던 영상(fromId)이 아직 그대로일 때만 다른 영상으로 바꿔 올린다 (그새 재생 화면으로 돌아갔거나 닫았으면 그대로 둠) */
  const showInMini = useCallback((fromId: string, next: PlayerEntry | null) => {
    if (!next || slotRef.current || entryRef.current?.props.mediaId !== fromId) return;
    restoreVersion.current++;
    initialId.current = next.props.mediaId;
    setEntry(next);
  }, []);
  /** <video> 작은 창이 고른 다음 영상이 유튜브일 때: 재생 화면으로 옮기지 않고 작은 창에서 바로 튼다 */
  const playLinkInMini = useCallback((fromId: string, item: QueueWindowItem, queue: MiniQueue, trackProgress?: boolean) => {
    showInMini(fromId, miniEntryFor(item, queue, trackProgress));
  }, [showInMini]);
  /**
   * 유튜브 작은 창에서 다른 영상으로 (끝났을 때·이전/다음 버튼): 작은 창에서 바로 튼다.
   * 어느 영상으로 갈지는 findQueueStep (목록 끝이면 반대쪽 끝, 영상이 하나뿐인 목록이면 전체 목록, 작은 창에서 못 트는 외부 사이트는 건너뜀)
   */
  const stepLinkInMini = useCallback(async (fromId: string, step: QueueStep, listQuery: string | undefined, trackProgress?: boolean, automatic = false) => {
    const item = step !== "prev" && takeQueuedNext(fromId);
    if (item) {
      showInMini(fromId, miniEntryFor(item, { items: [item], listQuery: listQuery ?? "", hasPrevBeyond: true, hasNextBeyond: true }, trackProgress));
      return;
    }
    const next = await findQueueStep(listQuery ?? "", fromId, step, (item, queue) => miniEntryFor(item, queue, trackProgress));
    if (!automatic || !sleepTimer.blocksContinuation()) showInMini(fromId, next);
  }, [showInMini, sleepTimer, takeQueuedNext]);

  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    if (!slot) {
      element.style.removeProperty("left");
      element.style.removeProperty("top");
      element.style.removeProperty("width");
      return;
    }
    let lastLeft = "";
    let lastTop = "";
    let lastWidth = "";
    let rafId = 0;

    const syncPosition = () => {
      const rect = slot.anchor.getBoundingClientRect();
      const left = `${rect.left + window.scrollX}px`;
      const top = `${rect.top + window.scrollY}px`;
      const width = `${rect.width}px`;
      if (left !== lastLeft) {
        element.style.left = left;
        lastLeft = left;
      }
      if (top !== lastTop) {
        element.style.top = top;
        lastTop = top;
      }
      if (width !== lastWidth) {
        element.style.width = width;
        lastWidth = width;
      }
    };
    const syncSize = () => {
      syncPosition();
      const height = element.getBoundingClientRect().height;
      if (height > 0) slot.setHeight(height);
    };
    const schedulePosition = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncPosition();
      });
    };

    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(slot.anchor);
    // Compact mode can move the slot without changing its own size.
    const playPage = slot.anchor.closest(".play-page");
    const topbar = playPage?.querySelector(".play-topbar");
    if (topbar) observer.observe(topbar);
    observer.observe(element);
    playPage?.addEventListener("animationend", schedulePosition);
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      playPage?.removeEventListener("animationend", schedulePosition);
      window.removeEventListener("resize", schedulePosition);
      window.removeEventListener("scroll", schedulePosition);
    };
  }, [slot, entry?.props.mediaId]);

  const onShorts = pathname === "/shorts";
  useEffect(() => {
    if (onShorts) host.current?.querySelector("video")?.pause();
  }, [onShorts]);

  useEffect(() => {
    const stop = () => { restoreVersion.current++; setEntry(null); setSlot(null); };
    window.addEventListener("media-privacy-change", stop);
    return () => window.removeEventListener("media-privacy-change", stop);
  }, []);

  const shown = entry && !comparing ? entry : null;
  const hasPlayer = Boolean(shown);
  useLayoutEffect(() => {
    if (!hasPlayer) sleepTimer.reset();
    return () => sleepTimer.reset();
  }, [hasPlayer, sleepTimer]);
  const queuedNext = pendingQueue.find(item => item.id !== (playback?.id ?? shown?.props.mediaId) && item.externalKind !== "external-page");
  const hasQueuedNext = queuedNext !== undefined;
  const playerKey = !shown ? "" : adopted?.id === shown.props.mediaId && shown.kind === "local" ? adopted.key : `${shown.kind}:${shown.props.mediaId}:${generation}`;
  useLayoutEffect(() => { playerKeyRef.current = playerKey; });
  return <PlayerContext.Provider value={contextValue}>
    <PlaybackContext.Provider value={shown ? playback : null}>{children}</PlaybackContext.Provider>
    {shown && <div ref={host} className={`persistent-player${slot ? "" : " is-mini"}`}>
      {shown.kind === "local"
        ? <VideoPlayer key={playerKey} {...shown.props} sleepTimer={sleepTimer} registerPip={registerPip} registerFullscreen={registerFullscreen} mini={!slot} pauseForShorts={onShorts} onPlaybackChange={updatePlayback} onCloseMini={closeMini}
            onMinimize={slot ? minimize : undefined} onRestoreMini={restoreMini} onHandoff={handoff}
            hasQueuedNext={hasQueuedNext} queuedNext={queuedNext} takeQueuedNext={takeQueuedNext}
            onMiniLinkTarget={(fromId, item, queue) => playLinkInMini(fromId, item, queue, shown.props.trackProgress)} />
        : <ExternalMediaPlayer key={playerKey} {...shown.props} sleepTimer={sleepTimer} registerPip={registerPip} registerFullscreen={registerFullscreen} mini={!slot} pauseForShorts={onShorts} onPlaybackChange={updatePlayback} onCloseMini={closeMini}
            onMinimize={slot ? minimize : undefined} onRestoreMini={restoreMini}
            hasQueuedNext={hasQueuedNext} onQueuedNext={() => {
              const item = takeQueuedNext(shown.props.mediaId);
              if (!item) return false;
              if (!slot) showInMini(shown.props.mediaId, miniEntryFor(item, { items: [item], listQuery: shown.props.listQuery ?? "", hasPrevBeyond: true, hasNextBeyond: true }, shown.props.trackProgress));
              else router.push(`/play/${encodeURIComponent(item.id)}?autoplay=1`);
              return true;
            }}
            onMiniStep={(step, automatic) => void stepLinkInMini(shown.props.mediaId, step, shown.props.listQuery, shown.props.trackProgress, automatic)} />}
    </div>}
  </PlayerContext.Provider>;
}

/** 재생 페이지의 플레이어 자리를 공통 플레이어에 연결한다. (listKey: 바뀌면 다시 연결할 재생 목록 조건) */
function PlayerSlot({ entry, listKey }: { entry: PlayerEntry; listKey?: string }) {
  const ctx = useContext(PlayerContext);
  const register = ctx?.register;
  const updateEntry = ctx?.updateEntry;
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const entryRef = useRef(entry);
  const registeredRef = useRef(false);
  const { mediaId, startAt } = entry.props;
  useLayoutEffect(() => { entryRef.current = entry; });
  useLayoutEffect(() => {
    if (typeof window === "undefined" || window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const raf = window.requestAnimationFrame(() => {
      if (!window.location.hash) {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [mediaId]);
  useLayoutEffect(() => {
    if (!register || !ref.current) return;
    registeredRef.current = true;
    const unregister = register(entryRef.current, { anchor: ref.current, setHeight });
    return () => {
      registeredRef.current = false;
      unregister();
    };
  }, [register, mediaId, listKey, startAt]);
  useLayoutEffect(() => {
    if (!registeredRef.current || !updateEntry) return;
    updateEntry(entry);
  }, [updateEntry, entry]);
  const minimized = ctx?.minimizedId === mediaId;
  return <div ref={ref} className={`persistent-player-slot${minimized ? " is-manually-minimized" : ""}`} style={!minimized && height ? { height } : undefined}>
    {minimized && <button type="button" className="btn btn-secondary" onClick={() => {
      ctx.restoreMini(entry);
    }}>재생 화면 다시 열기</button>}
  </div>;
}

/** 서버 재생 페이지의 <video> 플레이어 자리 */
export function PersistentPlayerSlot(props: VideoPlayerProps) {
  const entry = useMemo<PlayerEntry>(() => ({ kind: "local", props }), [props]);
  return <PlayerSlot entry={entry} listKey={props.queue?.listQuery} />;
}

/** 서버 재생 페이지의 유튜브 플레이어 자리 (다른 화면으로 가도 작은 창으로 이어 재생) */
export function PersistentYouTubeSlot(props: ExternalMediaPlayerProps) {
  const entry = useMemo<PlayerEntry>(() => ({ kind: "youtube", props }), [props]);
  return <PlayerSlot entry={entry} />;
}
