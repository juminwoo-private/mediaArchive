"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import VideoPlayer, { type VideoPlayerProps } from "@/components/VideoPlayer";

type Slot = { anchor: HTMLDivElement; setHeight: (height: number) => void };
type Register = (props: VideoPlayerProps, slot: Slot) => () => void;
const PlayerContext = createContext<Register | null>(null);
type Playback = { id: string; listQuery?: string; playing: boolean };
const PlaybackContext = createContext<Playback | null>(null);

export function useCurrentPlayback() {
  return useContext(PlaybackContext);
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
    const update = () => {
      const rect = slot.anchor.getBoundingClientRect();
      element.style.left = `${rect.left + window.scrollX}px`;
      element.style.top = `${rect.top + window.scrollY}px`;
      element.style.width = `${rect.width}px`;
      const height = element.getBoundingClientRect().height;
      if (height > 0) slot.setHeight(height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(slot.anchor);
    observer.observe(element);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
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

  return <PlayerContext.Provider value={register}>
    <PlaybackContext.Provider value={props && !comparing ? playback : null}>{children}</PlaybackContext.Provider>
    {props && !comparing && <div ref={host} className={`persistent-player${slot ? "" : " is-mini"}`}>
      <VideoPlayer key={`${props.mediaId}:${generation}`} {...props} mini={!slot} pauseForShorts={pathname === "/shorts"} onPlaybackChange={updatePlayback} onCloseMini={() => setProps(null)} />
    </div>}
  </PlayerContext.Provider>;
}

/** 서버 재생 페이지의 플레이어 위치를 공통 플레이어에 연결한다. */
export function PersistentPlayerSlot(props: VideoPlayerProps) {
  const register = useContext(PlayerContext);
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const propsRef = useRef(props);
  useLayoutEffect(() => { propsRef.current = props; });
  useLayoutEffect(() => {
    if (!register || !ref.current) return;
    return register(propsRef.current, { anchor: ref.current, setHeight });
  }, [register, props.mediaId, props.queue?.listQuery, props.startAt]);
  return <div ref={ref} className="persistent-player-slot" style={height ? { height } : undefined} />;
}
