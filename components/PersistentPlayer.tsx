"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import VideoPlayer, { type VideoPlayerProps } from "@/components/VideoPlayer";

type Slot = { anchor: HTMLDivElement; setHeight: (height: number) => void };
type Register = (props: VideoPlayerProps, slot: Slot) => () => void;
interface PlayerContextValue {
  register: Register;
  updateProps: (props: VideoPlayerProps) => void;
  clear: () => void;
}
const PlayerContext = createContext<PlayerContextValue | null>(null);
type Playback = { id: string; listQuery?: string; playing: boolean };
const PlaybackContext = createContext<Playback | null>(null);

export function useCurrentPlayback() {
  return useContext(PlaybackContext);
}

export function useClearPersistentPlayer() {
  return useContext(PlayerContext)?.clear ?? null;
}

/** 페이지 전환 시 플레이어의 DOM을 유지하고, 원래 자리 또는 작은 창에 표시한다. */
export function PersistentPlayerProvider({ children }: { children: React.ReactNode }) {
  const [props, setProps] = useState<VideoPlayerProps | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [generation, setGeneration] = useState(0);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const activeId = useRef<string | null>(null);
  const initialId = useRef<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const comparing = pathname === "/compare";
  const [wasComparing, setWasComparing] = useState(comparing);
  // Clear on route entry, during the same render that removes the video. Keeping
  // the old props would autoplay the mini player when leaving comparison.
  if (wasComparing !== comparing) {
    setWasComparing(comparing);
    if (comparing) {
      setProps(null);
      setSlot(null);
      setPlayback(null);
    }
  }
  const register = useCallback<Register>((next, nextSlot) => {
    if (initialId.current && (initialId.current !== next.mediaId || activeId.current !== next.mediaId)) {
      window.dispatchEvent(new Event("persistent-player-switch"));
    }
    if (initialId.current === next.mediaId && (next.startAt !== undefined || (activeId.current && activeId.current !== next.mediaId))) setGeneration(value => value + 1);
    initialId.current = next.mediaId;
    setProps(next);
    setSlot(nextSlot);
    return () => setSlot(current => current === nextSlot ? null : current);
  }, []);
  const updateProps = useCallback((next: VideoPlayerProps) => {
    setProps(current => (current && current.mediaId === next.mediaId ? next : current));
  }, []);
  const clear = useCallback(() => {
    initialId.current = null;
    activeId.current = null;
    setProps(null);
    setSlot(null);
    setPlayback(null);
  }, []);
  const contextValue = useMemo<PlayerContextValue>(() => ({ register, updateProps, clear }), [register, updateProps, clear]);
  const updatePlayback = useCallback((id: string, playing: boolean, listQuery?: string) => {
    activeId.current = id;
    setPlayback({ id, playing, listQuery });
  }, []);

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
    observer.observe(element);
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", schedulePosition);
      window.removeEventListener("scroll", schedulePosition);
    };
  }, [slot, props?.mediaId]);

  useEffect(() => {
    if (pathname === "/shorts") host.current?.querySelector("video")?.pause();
  }, [pathname]);

  useEffect(() => {
    const stop = () => { setProps(null); setSlot(null); };
    window.addEventListener("media-privacy-change", stop);
    return () => window.removeEventListener("media-privacy-change", stop);
  }, []);

  return <PlayerContext.Provider value={contextValue}>
    <PlaybackContext.Provider value={props && !comparing ? playback : null}>{children}</PlaybackContext.Provider>
    {props && !comparing && <div ref={host} className={`persistent-player${slot ? "" : " is-mini"}`}>
      <VideoPlayer key={`${props.mediaId}:${generation}`} {...props} mini={!slot} pauseForShorts={pathname === "/shorts"} onPlaybackChange={updatePlayback} onCloseMini={() => setProps(null)} />
    </div>}
  </PlayerContext.Provider>;
}

/** 서버 재생 페이지의 플레이어 위치를 공통 플레이어에 연결한다. */
export function PersistentPlayerSlot(props: VideoPlayerProps) {
  const ctx = useContext(PlayerContext);
  const register = ctx?.register;
  const updateProps = ctx?.updateProps;
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const propsRef = useRef(props);
  const registeredRef = useRef(false);
  useLayoutEffect(() => { propsRef.current = props; });
  useLayoutEffect(() => {
    if (typeof window === "undefined" || window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const raf = window.requestAnimationFrame(() => {
      if (!window.location.hash) {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [props.mediaId]);
  useLayoutEffect(() => {
    if (!register || !ref.current) return;
    registeredRef.current = true;
    const unregister = register(propsRef.current, { anchor: ref.current, setHeight });
    return () => {
      registeredRef.current = false;
      unregister();
    };
  }, [register, props.mediaId, props.queue?.listQuery, props.startAt]);
  useLayoutEffect(() => {
    if (!registeredRef.current || !updateProps) return;
    updateProps(props);
  }, [updateProps, props]);
  return <div ref={ref} className="persistent-player-slot" style={height ? { height } : undefined} />;
}
