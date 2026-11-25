import { useEffect, useRef, type RefObject } from "react";
import { frameHue } from "@/lib/frame-hue";

export function useMiniPlayerAccent(
  playerRef: RefObject<HTMLDivElement | null>,
  videoRef: RefObject<HTMLVideoElement | null>,
  mini: boolean,
  mediaId: string,
  src?: string,
  poster?: string,
) {
  const lastSample = useRef<{ id: string; hue: number | null } | null>(null);
  useEffect(() => {
    const player = playerRef.current;
    const video = videoRef.current;
    if (!mini || !player || !video || !src) return;

    const apply = (hue: number | null) => {
      if (hue === null) player.style.removeProperty("--mini-player-accent");
      else player.style.setProperty("--mini-player-accent", `hsl(${hue} 72% 60%)`);
    };
    const previous = lastSample.current;
    if (previous?.id === mediaId) {
      apply(previous.hue);
      return;
    }

    let image: HTMLImageElement | undefined;
    let finished = false;
    const finish = (hue: number | null) => {
      if (finished) return;
      finished = true;
      lastSample.current = { id: mediaId, hue };
      apply(hue);
    };
    const loadPoster = () => {
      if (finished || image) return;
      if (!poster) { finish(null); return; }
      image = new Image();
      if (/^https?:\/\//i.test(poster)) image.crossOrigin = "anonymous";
      const artwork = image;
      artwork.onload = () => finish(frameHue(artwork));
      artwork.onerror = () => finish(null);
      artwork.src = poster;
    };
    const sample = () => {
      if (finished || video.currentSrc !== video.src || video.readyState < 2 || video.seeking) return;
      const hue = video.videoWidth && video.videoHeight ? frameHue(video) : null;
      if (hue === null) loadPoster();
      else finish(hue);
    };
    video.addEventListener("loadeddata", sample);
    video.addEventListener("seeked", sample);
    video.addEventListener("error", loadPoster);
    if (video.error) loadPoster();
    else sample();
    return () => {
      finished = true;
      video.removeEventListener("loadeddata", sample);
      video.removeEventListener("seeked", sample);
      video.removeEventListener("error", loadPoster);
      if (image) { image.onload = null; image.onerror = null; }
    };
  }, [playerRef, videoRef, mini, mediaId, src, poster]);
}
