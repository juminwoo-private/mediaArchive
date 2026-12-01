"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import SceneBar from "@/components/SceneBar";
import ChapterList from "@/components/ChapterList";
import SegmentMarkers, { type Marker } from "@/components/SegmentMarkers";
import LyricsPanel from "@/components/LyricsPanel";
import ShareSceneButton from "@/components/ShareSceneButton";
import UpgradeToLocalButton from "@/components/UpgradeToLocalButton";
import { useClearPersistentPlayer } from "@/components/PersistentPlayer";
import { ReactionBar, ReactionOverlay, useMediaReactions } from "@/components/ReactionBar";
import { activeLyricIndex, parseLyrics } from "@/lib/lyrics";
import type { ExternalPlaybackInfo } from "@/lib/external-media";
import { clearYouTubeCaptions, loadYouTubeIframeApi, type YTPlayerInstance } from "@/lib/youtube-iframe-api";
import styles from "./ExternalMediaPlayer.module.css";

export interface ExternalMediaPlayerProps {
  mediaId: string;
  title: string;
  playback: Extract<ExternalPlaybackInfo, { kind: "youtube" | "external-page" }>;
  poster?: string;
  durationSec?: number | null;
  lyrics?: string | null;
  lyricsOffsetMs?: number;
  canEditLyrics?: boolean;
  resumeFrom?: number;
  trackProgress?: boolean;
  next?: { href: string; title: string } | null;
  markers?: Marker[];
  chapters?: Marker[];
  canEditMarkers?: boolean;
  canUpgrade?: boolean;
  startAt?: number;
  shareScene?: { title: string; origin?: string };
}

const PROGRESS_SAVE_INTERVAL_MS = 10_000;

export default function ExternalMediaPlayer({
  mediaId,
  title,
  playback,
  poster,
  durationSec = null,
  lyrics = null,
  lyricsOffsetMs = 0,
  canEditLyrics = false,
  resumeFrom = 0,
  trackProgress = false,
  next = null,
  markers = [],
  chapters = [],
  canEditMarkers = false,
  canUpgrade = false,
  startAt,
  shareScene,
}: ExternalMediaPlayerProps) {
  const router = useRouter();
  const clearPersistentPlayer = useClearPersistentPlayer();
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const lastSavedAtRef = useRef(0);
  const latestProgressRef = useRef({ currentTime: startAt ?? resumeFrom ?? 0, duration: durationSec ?? 0 });

  const [currentTime, setCurrentTime] = useState(startAt ?? resumeFrom ?? 0);
  const [duration, setDuration] = useState(durationSec ?? 0);
  const [playing, setPlaying] = useState(false);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [markersList, setMarkersList] = useState<Marker[]>(markers);
  const [chaptersList, setChaptersList] = useState<Marker[]>(chapters);
  const [activeSegment, setActiveSegment] = useState<Marker | null>(null);

  const [savedLyrics, setSavedLyrics] = useState(() => parseLyrics(lyrics ?? "").text);
  const [lyricsDraft, setLyricsDraft] = useState<string | null>(null);
  const [offsetMs, setOffsetMs] = useState(lyricsOffsetMs);
  const [savedOffsetMs, setSavedOffsetMs] = useState(lyricsOffsetMs);

  const parsedLyrics = useMemo(() => {
    try {
      return parseLyrics(lyricsDraft ?? savedLyrics);
    } catch {
      return { format: "plain" as const, text: lyricsDraft ?? savedLyrics, cues: [] };
    }
  }, [lyricsDraft, savedLyrics]);

  const reactions = useMediaReactions(mediaId, true, currentTime, playing);

  const activeCueIndex = useMemo(
    () => (parsedLyrics.cues.length > 0 ? activeLyricIndex(parsedLyrics.cues, currentTime, offsetMs) : -1),
    [parsedLyrics.cues, currentTime, offsetMs],
  );

  // 로컬 미니플레이어가 떠 있다면 외부 링크 재생 시작 시 정리한다
  useEffect(() => {
    clearPersistentPlayer?.();
  }, [clearPersistentPlayer, mediaId]);

  // 재생 페이지 진입 시 상단 플레이어 위치부터 보이도록 스크롤을 최상단으로 맞춘다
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

  useEffect(() => {
    latestProgressRef.current = { currentTime, duration };
  }, [currentTime, duration]);

  const saveProgress = useCallback((useBeacon = false) => {
    if (!trackProgress || playback.kind !== "youtube") return;
    const livePlayer = playerRef.current;
    const pos = livePlayer?.getCurrentTime?.() ?? latestProgressRef.current.currentTime;
    const dur = livePlayer?.getDuration?.() || latestProgressRef.current.duration;
    if (!dur || !Number.isFinite(dur) || dur <= 0) return;

    lastSavedAtRef.current = Date.now();
    const payload = JSON.stringify({ position: pos, duration: dur });
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon(`/api/progress/${mediaId}`, new Blob([payload], { type: "text/plain" }));
    } else {
      fetch(`/api/progress/${mediaId}`, { method: "POST", body: payload, keepalive: true }).catch(() => {});
    }
  }, [mediaId, playback.kind, trackProgress]);

  useEffect(() => {
    if (playback.kind !== "youtube") return;
    let disposed = false;
    let pollTimer: number | null = null;

    const clearPoll = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startSeconds = Math.max(0, Math.floor(startAt ?? resumeFrom ?? 0));
    let clearedOnApiChange = false;
    let clearedOnFirstPlay = false;

    loadYouTubeIframeApi()
      .then(YT => {
        if (disposed || !hostRef.current) return;
        const player = new YT.Player(hostRef.current, {
          host: "https://www.youtube-nocookie.com",
          videoId: playback.videoId,
          playerVars: {
            autoplay: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            cc_load_policy: 0,
            iv_load_policy: 3,
            start: startSeconds,
          },
          events: {
            onReady: event => {
              if (disposed) return;
              clearYouTubeCaptions(event.target);
              const reportedDuration = event.target.getDuration?.();
              if (Number.isFinite(reportedDuration) && reportedDuration > 0) {
                setDuration(reportedDuration);
              }
            },
            onApiChange: event => {
              if (disposed || clearedOnApiChange) return;
              clearedOnApiChange = true;
              clearYouTubeCaptions(event.target);
            },
            onStateChange: event => {
              if (disposed) return;
              const state = event.data;
              const isPlaying = state === (YT.PlayerState?.PLAYING ?? 1);
              setPlaying(isPlaying);
              if (isPlaying) {
                if (!clearedOnFirstPlay) {
                  clearedOnFirstPlay = true;
                  clearYouTubeCaptions(event.target);
                }
                setCountdown(null);
                const reportedDuration = event.target.getDuration?.();
                if (Number.isFinite(reportedDuration) && reportedDuration > 0) {
                  setDuration(reportedDuration);
                }
                clearPoll();
                pollTimer = window.setInterval(() => {
                  const time = event.target.getCurrentTime?.() ?? 0;
                  setCurrentTime(time);
                  if (Date.now() - lastSavedAtRef.current > PROGRESS_SAVE_INTERVAL_MS) {
                    saveProgress();
                  }
                }, 400);
              } else {
                clearPoll();
                const time = event.target.getCurrentTime?.() ?? 0;
                setCurrentTime(time);
                if (state === (YT.PlayerState?.PAUSED ?? 2) || state === (YT.PlayerState?.ENDED ?? 0)) {
                  saveProgress(true);
                }
                if (state === (YT.PlayerState?.ENDED ?? 0) && next) {
                  setCountdown(5);
                }
              }
            },
            onError: () => {
              if (!disposed) {
                setPlaying(false);
                clearPoll();
                setEmbedError("이 영상은 외부 사이트 정책상 내장 플레이어 재생이 제한되어 있습니다.");
              }
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!disposed) {
          setEmbedError("YouTube 플레이어를 불러오지 못했습니다. 원본 링크에서 시청하거나 파일로 소장할 수 있습니다.");
        }
      });

    return () => {
      disposed = true;
      clearPoll();
      saveProgress(true);
      try {
        playerRef.current?.destroy();
      } catch {
        // ignore YouTube iframe teardown errors
      }
      playerRef.current = null;
    };
  }, [mediaId, next, playback, resumeFrom, saveProgress, startAt]);

  // 탭 전환/창 닫기 시 진행률 저장
  useEffect(() => {
    if (playback.kind !== "youtube") return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveProgress(true);
    };
    const onPageHide = () => saveProgress(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [playback.kind, saveProgress]);

  // 구간 마커 단독 재생 중 끝 시각에 도달하면 일시 정지
  useEffect(() => {
    if (!activeSegment || !playing) return;
    if (currentTime >= activeSegment.endSec) {
      playerRef.current?.pauseVideo?.();
      const raf = window.requestAnimationFrame(() => setActiveSegment(null));
      return () => window.cancelAnimationFrame(raf);
    }
  }, [activeSegment, currentTime, playing]);

  // 재생 완료 후 다음 영상 카운트다운
  useEffect(() => {
    if (countdown === null || !next) return;
    if (countdown <= 0) {
      router.push(next.href);
      return;
    }
    const timer = window.setTimeout(() => setCountdown(c => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, next, router]);

  const getCurrentTime = useCallback(() => {
    return playerRef.current?.getCurrentTime?.() ?? currentTime;
  }, [currentTime]);

  const seekTo = useCallback((seconds: number, autoPlay = false) => {
    const target = Math.max(0, seconds);
    playerRef.current?.seekTo?.(target, true);
    if (autoPlay) playerRef.current?.playVideo?.();
    setCurrentTime(target);
  }, []);

  const showFallbackCard = playback.kind === "external-page" || Boolean(embedError);
  const externalHostname = playback.kind === "external-page" ? playback.hostname : "youtube.com";

  return (
    <div className={styles.wrap}>
      <div className={styles.stage}>
        {showFallbackCard ? (
          <div className={styles.fallbackCard}>
            {poster && (
              <div
                className={styles.fallbackBackdrop}
                style={{ backgroundImage: `url(${JSON.stringify(poster)})` }}
                aria-hidden="true"
              />
            )}
            <div className={styles.fallbackContent}>
              <span className={styles.hostPill}>
                <Icon name="link" size={14} />
                {externalHostname}
              </span>
              <p className={styles.fallbackDesc}>
                {embedError ?? "이 사이트의 영상은 원본 페이지에서 재생되거나 파일로 내려받아 아카이브에서 재생할 수 있습니다."}
              </p>
              <div className={styles.fallbackActions}>
                <a href={playback.sourceUrl} target="_blank" rel="noreferrer" className="btn btn-primary">
                  <Icon name="externalLink" size={16} />
                  원본 사이트에서 재생
                </a>
                {canUpgrade && <UpgradeToLocalButton mediaId={mediaId} />}
              </div>
            </div>
          </div>
        ) : (
          <div ref={hostRef} className={styles.iframeHost} aria-label={`${title} YouTube 플레이어`} />
        )}

        <ReactionOverlay items={reactions.floating} />

        {countdown !== null && next && (
          <div className={styles.autoNextOverlay} role="status" aria-live="polite">
            <span className={styles.autoNextTitle}>{countdown}초 후 다음 영상</span>
            <span className={styles.autoNextName}>{next.title}</span>
            <div className={styles.autoNextBtns}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => router.push(next.href)}>
                지금 재생
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCountdown(null)}>
                취소
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={styles.statusStrip}>
        <span className={styles.statusInfo} style={{ marginRight: "auto" }}>
          <Icon name="link" size={14} />
          링크 스트리밍 모드 · 로컬 디스크 용량 0
        </span>
        {shareScene && playback.kind === "youtube" && !embedError && (
          <ShareSceneButton
            mediaId={mediaId}
            title={shareScene.title}
            origin={shareScene.origin}
            getTime={getCurrentTime}
          />
        )}
        {canUpgrade && <UpgradeToLocalButton mediaId={mediaId} compact />}
      </div>

      {playback.kind === "youtube" && !embedError && duration > 0 && (chaptersList.length > 0 || markersList.length > 0 || reactions.buckets.length > 0) && (
        <SceneBar
          duration={duration}
          currentTime={currentTime}
          chapters={chaptersList}
          segments={markersList}
          preview={null}
          reactions={reactions.buckets}
          onSeek={sec => {
            reactions.showAt(sec);
            seekTo(sec);
          }}
        />
      )}

      {playback.kind === "youtube" && !embedError && (chaptersList.length > 0 || canEditMarkers) && (
        <ChapterList
          mediaId={mediaId}
          chapters={chaptersList}
          currentTime={currentTime}
          canEdit={canEditMarkers}
          duration={duration > 0 ? duration : undefined}
          hasSourceUrl
          getTime={getCurrentTime}
          onJump={c => {
            setActiveSegment(null);
            seekTo(c.startSec, true);
          }}
          onRemoved={id => setChaptersList(prev => prev.filter(c => c.id !== id))}
          onChaptersChange={setChaptersList}
        />
      )}

      {playback.kind === "youtube" && !embedError && (markersList.length > 0 || canEditMarkers) && (
        <SegmentMarkers
          mediaId={mediaId}
          markers={markersList}
          onChange={setMarkersList}
          currentTime={currentTime}
          canEdit={canEditMarkers}
          getTime={getCurrentTime}
          onPlay={marker => {
            setActiveSegment(marker);
            seekTo(marker.startSec, true);
          }}
        />
      )}

      <ReactionBar
        buckets={reactions.buckets}
        total={reactions.total}
        duration={duration}
        currentTime={currentTime}
        showOverlay={reactions.showOverlay}
        sending={reactions.sending}
        onToggleOverlay={() => reactions.setShowOverlay(prev => !prev)}
        onStamp={emoji => reactions.stamp(emoji, getCurrentTime())}
        onSeek={sec => {
          reactions.showAt(sec);
          seekTo(sec, true);
        }}
      />

      {(parsedLyrics.text || canEditLyrics) && (
        <LyricsPanel
          mediaId={mediaId}
          lyrics={parsedLyrics}
          activeIndex={activeCueIndex}
          offsetMs={offsetMs}
          savedOffsetMs={savedOffsetMs}
          onOffsetSaved={setSavedOffsetMs}
          canEdit={canEditLyrics}
          onOffsetChange={setOffsetMs}
          onSeek={sec => seekTo(sec, true)}
          title={title}
          duration={duration > 0 ? duration : undefined}
          dirty={lyricsDraft !== null && lyricsDraft !== savedLyrics}
          onLyricsChange={setLyricsDraft}
          onLyricsSaved={val => {
            setSavedLyrics(val);
            setLyricsDraft(null);
          }}
          onRevert={() => {
            setLyricsDraft(null);
            setOffsetMs(savedOffsetMs);
          }}
        />
      )}
    </div>
  );
}
