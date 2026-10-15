"use client";

import { useRef, useState } from "react";
import { HIGHLIGHT_SEC, highlightStart } from "@/lib/highlight";

interface PreviewVideoProps {
  mediaId: string;
  durationSec?: number | null;
  className?: string;
}

/** 카드·추천 배너 위에 겹치는 소리 없는 미리보기. 재생이 시작되면 서서히 나타나고, 파일이 없으면 아무것도 보이지 않는다.
 *  가벼운 720p 사본을 먼저 시도하고, 아직 없으면(404) 원본으로 */
export default function PreviewVideo({ mediaId, durationSec, className = "" }: PreviewVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [tryLow, setTryLow] = useState(true);
  const [failed, setFailed] = useState(false);
  const start = highlightStart(durationSec);

  if (failed) return null;

  return (
    <video
      ref={videoRef}
      className={`preview-video${playing ? " is-playing" : ""} ${className}`}
      src={`/api/stream?id=${mediaId}&type=video${tryLow ? "&q=720" : ""}#t=${start}`}
      muted
      autoPlay
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      onPlaying={() => setPlaying(true)}
      onError={() => (tryLow ? setTryLow(false) : setFailed(true))}
      onTimeUpdate={() => {
        const video = videoRef.current;
        if (video && video.currentTime > start + HIGHLIGHT_SEC) video.currentTime = start;
      }}
      onEnded={() => {
        const video = videoRef.current;
        if (!video) return;
        video.currentTime = start;
        video.play().catch(() => {});
      }}
    />
  );
}
