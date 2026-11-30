"use client";

import { useEffect, useRef, useState } from "react";
import { HIGHLIGHT_SEC, SCENE_PREVIEW_SEC, highlightStart } from "@/lib/highlight";
import { formatDuration } from "@/lib/format-media";

interface PreviewVideoProps {
  mediaId: string;
  durationSec?: number | null;
  className?: string;
  /** When provided, plays one silent five-second scene instead of the looping hover preview. */
  sceneStartSec?: number;
  sceneLabel?: string;
  scenePaused?: boolean;
  onSceneEnd?: () => void;
  onSceneError?: () => void;
  onPlaybackBlocked?: (blocked: boolean) => void;
}

/** 카드·추천 배너 위에 겹치는 소리 없는 미리보기. 재생이 시작되면 서서히 나타나고, 파일이 없으면 아무것도 보이지 않는다.
 *  가벼운 720p 사본을 먼저 시도하고, 아직 없으면(404) 원본으로 */
export default function PreviewVideo({ mediaId, durationSec, className = "", sceneStartSec, sceneLabel, scenePaused = false, onSceneEnd, onSceneError, onPlaybackBlocked }: PreviewVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressRef = useRef<HTMLProgressElement>(null);
  const playAttemptRef = useRef(0);
  const sceneFinished = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [tryLow, setTryLow] = useState(true);
  const [failed, setFailed] = useState(false);
  const [readySource, setReadySource] = useState<string | null>(null);
  const isScene = sceneStartSec !== undefined;
  const start = highlightStart(durationSec);
  const sceneStart = sceneStartSec ?? 0;
  const streamUrl = `/api/stream?id=${mediaId}&type=video${tryLow ? "&q=720" : ""}`;
  const source = `${streamUrl}#t=${isScene ? sceneStart : start}`;
  const sceneStatus = scenePaused ? "일시 정지" : !playing || waiting ? "불러오는 중…" : "";

  useEffect(() => {
    const video = videoRef.current;
    if (!isScene || !video || readySource !== source || sceneFinished.current) return;
    if (scenePaused) {
      video.pause();
      return;
    }
    const attempt = ++playAttemptRef.current;
    void video.play().catch(error => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (videoRef.current !== video || playAttemptRef.current !== attempt) return;
      setFailed(true);
      onSceneError?.();
    });
    return () => { playAttemptRef.current += 1; };
  }, [isScene, onSceneError, readySource, scenePaused, source]);

  if (failed) return null;

  function finishScene(video: HTMLVideoElement) {
    if (sceneFinished.current) return;
    sceneFinished.current = true;
    video.pause();
    onSceneEnd?.();
  }

  const videoElement = (
    <video
      ref={videoRef}
      className={`preview-video${playing ? " is-playing" : ""} ${className}`}
      src={source}
      muted
      autoPlay={!isScene}
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      onPlaying={() => { setPlaying(true); setWaiting(false); onPlaybackBlocked?.(false); }}
      onWaiting={() => { if (isScene) setWaiting(true); }}
      onError={() => {
        playAttemptRef.current += 1;
        setPlaying(false);
        if (tryLow) setTryLow(false);
        else {
          setFailed(true);
          if (isScene) onSceneError?.();
        }
      }}
      onLoadedMetadata={event => {
        if (!isScene) {
          if (onPlaybackBlocked) {
            const video = event.currentTarget;
            void video.play().catch(error => {
              if (videoRef.current === video && error.name === "NotAllowedError") onPlaybackBlocked(true);
            });
          }
          return;
        }
        event.currentTarget.currentTime = sceneStart;
        setReadySource(source);
      }}
      onTimeUpdate={() => {
        const video = videoRef.current;
        if (!video) return;
        const progress = progressRef.current;
        if (progress) {
          progress.max = Math.max(0.01, Math.min(SCENE_PREVIEW_SEC, video.duration - sceneStart) || SCENE_PREVIEW_SEC);
          progress.value = Math.max(0, video.currentTime - sceneStart);
        }
        if (isScene && video.currentTime >= sceneStart + SCENE_PREVIEW_SEC) {
          finishScene(video);
        } else if (!isScene && video.currentTime > start + HIGHLIGHT_SEC) video.currentTime = start;
      }}
      onEnded={() => {
        const video = videoRef.current;
        if (!video) return;
        if (isScene) {
          finishScene(video);
          return;
        }
        video.currentTime = start;
        video.play().catch(() => {});
      }}
    />
  );
  return <>
    {videoElement}
    {isScene && sceneLabel && (
      <span className="scene-preview-indicator" aria-hidden="true">
        <span className="scene-preview-tag">
          <span className="scene-preview-name">{sceneLabel}</span>{" "}
          <span className="scene-preview-time">{formatDuration(sceneStart)}</span>
          {sceneStatus && <span className="scene-preview-status">{sceneStatus}</span>}
        </span>
        {playing && <progress ref={progressRef} max={SCENE_PREVIEW_SEC} value={0} />}
      </span>
    )}
  </>;
}
