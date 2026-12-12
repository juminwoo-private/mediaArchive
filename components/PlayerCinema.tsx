"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";

const STORAGE_KEY = "media-archive-ambient-light";
const CHANGE_EVENT = "media-archive-ambient-change";
const AMBIENT_LEVELS = { off: "끔", low: "약하게", normal: "보통", high: "강하게" } as const;
type AmbientLevel = keyof typeof AMBIENT_LEVELS;
const defaultLevel = () => "normal" as const;
let storedLevel: AmbientLevel = "normal";

function readLevel(): AmbientLevel {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value && Object.hasOwn(AMBIENT_LEVELS, value)) return value as AmbientLevel;
  } catch {
    // Preferences remain available for the current page when storage is blocked.
  }
  return storedLevel;
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(CHANGE_EVENT, listener);
  };
}

export function useAmbientLevel() {
  return useSyncExternalStore(subscribe, readLevel, defaultLevel);
}

export function AmbientLevelSelect({ level }: { level: AmbientLevel }) {
  return (
    <label className="player-control cinema-ambient-control">
      <span>앰비언트 조명</span>
      <select className="input-field player-select" value={level} onChange={event => {
        storedLevel = event.target.value as AmbientLevel;
        try { localStorage.setItem(STORAGE_KEY, storedLevel); } catch { /* storage unavailable */ }
        window.dispatchEvent(new Event(CHANGE_EVENT));
      }}>
        {Object.entries(AMBIENT_LEVELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  );
}

export function AmbientLight({ level, videoRef, src, poster }: {
  level: AmbientLevel;
  videoRef?: RefObject<HTMLVideoElement | null>;
  src?: string;
  poster?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const enabled = level !== "off";

  useEffect(() => {
    const light = ref.current;
    if (!enabled || !light) return;
    const video = videoRef?.current;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const canvas = document.createElement("canvas");
    const width = 12;
    const height = 8;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    let frameSampled = false;
    let blocked = false;
    let artwork: HTMLImageElement | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;

    function paint(source: CanvasImageSource) {
      if (!context || !light) return false;
      try {
        context.clearRect(0, 0, width, height);
        context.drawImage(source, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        for (const [edge, start, end] of [["left", 0, 4], ["center", 4, 8], ["right", 8, 12]] as const) {
          let red = 0;
          let green = 0;
          let blue = 0;
          for (let y = 0; y < height; y++) {
            for (let x = start; x < end; x++) {
              const pos = (y * width + x) * 4;
              const alpha = data[pos + 3] / 255;
              red += data[pos] * alpha;
              green += data[pos + 1] * alpha;
              blue += data[pos + 2] * alpha;
            }
          }
          const divisor = height * (end - start);
          light.style.setProperty(`--cinema-${edge}`, `rgb(${red / divisor} ${green / divisor} ${blue / divisor})`);
        }
        return true;
      } catch {
        // Reset the canvas after a cross-origin frame so artwork can still be sampled.
        canvas.width = width;
        return false;
      }
    }

    function sample() {
      if (!video || blocked || document.hidden || video.ownerDocument !== document || video.currentSrc !== video.src
        || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.seeking || !video.videoWidth
        || (motion.matches && frameSampled)) return;
      frameSampled = paint(video);
      blocked = !frameSampled;
      if (blocked) clearInterval(timer);
    }

    function refresh() {
      clearInterval(timer);
      sample();
      if (video && !video.paused && !document.hidden && !motion.matches && !blocked) timer = setInterval(sample, 750);
    }

    if (poster) {
      artwork = new Image();
      artwork.crossOrigin = "anonymous";
      const image = artwork;
      image.onload = () => { if (!frameSampled) paint(image); };
      image.src = poster;
    }
    const videoEvents = ["loadeddata", "seeked", "play", "pause", "ended"];
    videoEvents.forEach(event => video?.addEventListener(event, refresh));
    document.addEventListener("visibilitychange", refresh);
    motion.addEventListener("change", refresh);
    refresh();
    return () => {
      clearInterval(timer);
      if (artwork) artwork.onload = null;
      videoEvents.forEach(event => video?.removeEventListener(event, refresh));
      document.removeEventListener("visibilitychange", refresh);
      motion.removeEventListener("change", refresh);
      ["left", "center", "right"].forEach(edge => light.style.removeProperty(`--cinema-${edge}`));
    };
  }, [enabled, videoRef, src, poster]);

  if (!enabled) return null;
  return <div className="cinema-ambient" data-level={level} ref={ref} aria-hidden="true"><i /><i /><i /></div>;
}

export default function ExternalCinemaStage({ poster, children }: { poster?: string; children: ReactNode }) {
  const level = useAmbientLevel();
  return (
    <>
      <div className="cinema-external-stage">
        {poster && <AmbientLight level={level} poster={poster} />}
        {children}
      </div>
      {poster && <div className="cinema-external-controls"><AmbientLevelSelect level={level} /></div>}
    </>
  );
}
