"use client";

import { MobilePlayerSheet } from "@/components/MobilePlaybackControls";
import { usePlayerGestures } from "@/components/usePlayerGestures";
import { beginTemporaryPlaybackRate } from "@/lib/player-gestures";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import PlaybackTabs from "@/components/PlaybackTabs";
import FocusModeButton from "@/components/FocusModeButton";
import SleepTimerControl from "@/components/SleepTimerControl";
import type { SleepTimerSession } from "@/lib/sleep-timer";
import { AmbientLevelSelect, useAmbientLevel } from "@/components/PlayerCinema";
import SceneBar from "@/components/SceneBar";
import ChapterList from "@/components/ChapterList";
import SegmentMarkers, { type Marker } from "@/components/SegmentMarkers";
import LyricsPanel from "@/components/LyricsPanel";
import ShareSceneButton from "@/components/ShareSceneButton";
import UpgradeToLocalButton from "@/components/UpgradeToLocalButton";
import { ReactionBar, ReactionOverlay, useMediaReactions } from "@/components/ReactionBar";
import { activeLyricIndex, parseLyrics } from "@/lib/lyrics";
import { continuationHref, describeYouTubeEmbedError, type ExternalPlaybackInfo, type YouTubeEmbedErrorInfo } from "@/lib/external-media";
import { PLAY_MODES, fetchPlayQueue, loadPlayMode, markPlayed, pickShuffleItem, savePlayMode, type PlayMode } from "@/lib/play-order";
import { documentPip, openDocPipWindow, parkPipWindow, takeParkedPipEntry, type ParkedPipSession } from "@/lib/doc-pip";
import { clearYouTubeCaptions, loadYouTubeIframeApi, type YTNamespace, type YTPlayerInstance } from "@/lib/youtube-iframe-api";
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
  autoPlay?: boolean;
  prev?: { href: string; title: string } | null;
  next?: { href: string; title: string } | null;
  loopFirst?: { href: string; title: string } | null;
  markers?: Marker[];
  chapters?: Marker[];
  canEditMarkers?: boolean;
  canUpgrade?: boolean;
  startAt?: number;
  shareScene?: { title: string; origin?: string };
  /** 영상·장면 막대 바로 아래에 둘 제목·정보·버튼 묶음 (재생 페이지가 만들어 넘김, 작은 창에선 숨김) */
  header?: ReactNode;
  /** 재생 화면으로 돌아갈 때 붙일 목록 조건 (?list=… 등) */
  listQuery?: string;
  /** 아래부터는 공통 플레이어(PersistentPlayer)가 넘긴다: 다른 화면으로 가면 작은 창으로 이어 재생 */
  mini?: boolean;
  onCloseMini?: () => void;
  sleepTimer?: SleepTimerSession;
  pauseForShorts?: boolean;
  onPlaybackChange?: (id: string, playing: boolean, listQuery?: string) => void;
  /** 작은 창에서 다른 영상으로 (끝났을 때·이전/다음 버튼): 공통 플레이어가 그 영상을 작은 창에 올린다 */
  onMiniStep?: (step: "next" | "prev" | "shuffle", automatic?: boolean) => void;
  hasQueuedNext?: boolean;
  onQueuedNext?: () => boolean;
  registerPip?: (action: (() => void) | null, active?: boolean) => void;
  registerFullscreen?: (action: (() => void) | null) => void;
  onMinimize?: () => void;
  onRestoreMini?: () => boolean;
  bookmarkUserId?: string;
  /** 작은 창이 재생 목록 정보만으로 만든 플레이어 (가사·구간·챕터 없음). 재생 화면에 붙어 이 값이 빠지면 받은 값으로 맞춘다 */
  queueOnly?: boolean;
}

const PROGRESS_SAVE_INTERVAL_MS = 10_000;
const subscribeNothing = () => () => {};
const PLAY_MODE_ICONS = {
  off: "square",
  sequential: "listVideo",
  repeat: "refresh",
  shuffle: "shuffle",
} as const;

type YouTubePlayerHandlers = {
  onReady?: (player: YTPlayerInstance) => void;
  onApiChange?: (player: YTPlayerInstance) => void;
  onStateChange?: (state: number, player: YTPlayerInstance) => void;
  onError?: (code?: number) => void;
};

type YouTubeHandlerBinding = {
  handlers: YouTubePlayerHandlers;
  stop: () => void;
};

type YouTubePipSession = {
  yt: YTNamespace;
  player: YTPlayerInstance;
  layer: HTMLDivElement;
  setHandlers: (handlers: YouTubeHandlerBinding | null) => void;
  destroy: () => void;
};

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
  autoPlay = false,
  prev = null,
  next = null,
  loopFirst = null,
  markers = [],
  chapters = [],
  canEditMarkers = false,
  canUpgrade = false,
  startAt,
  shareScene,
  header,
  listQuery,
  mini = false,
  onCloseMini,
  sleepTimer,
  pauseForShorts = false,
  onPlaybackChange,
  onMiniStep,
  hasQueuedNext,
  onQueuedNext,
  registerPip,
  registerFullscreen,
  onMinimize,
  onRestoreMini,
  bookmarkUserId,
  queueOnly = false,
}: ExternalMediaPlayerProps) {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);
  const titleRef = useRef(title);
  useEffect(() => {
    titleRef.current = title;
  }, [title]);
  const toast = useToast();
  const hostRef = useRef<HTMLDivElement>(null);
  const gripRef = useRef<HTMLDivElement>(null);
  const gestureHeaderRef = useRef<HTMLDivElement>(null);
  const miniTitleRef = useRef<HTMLButtonElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  // 화면 속 화면 창이 열려 있으면 그 창의 플레이어가 재생을 맡는다 (본 화면 플레이어는 멈춰 둠)
  const pipPlayerRef = useRef<YTPlayerInstance | null>(null);
  /** 창이 열려 있는 동안 true: 본 화면 플레이어는 이벤트를 무시하고 자동 재생도 하지 않는다 */
  const pipOpenRef = useRef(false);
  const activePlayer = () => pipPlayerRef.current ?? playerRef.current;
  const lastSavedAtRef = useRef(0);
  const viewingRef = useRef<{ id: string; startedAt: number } | null>(null);
  const latestProgressRef = useRef({ currentTime: startAt ?? resumeFrom ?? 0, duration: durationSec ?? 0 });
  const sequentialNext = next ?? loopFirst;
  const nextRef = useRef(sequentialNext);
  useEffect(() => {
    nextRef.current = sequentialNext;
  }, [sequentialNext]);

  const [currentTime, setCurrentTime] = useState(startAt ?? resumeFrom ?? 0);
  const [duration, setDuration] = useState(durationSec ?? 0);
  const [playing, setPlaying] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsId = useId();
  const ambientLevel = useAmbientLevel();
  // 재생 순서는 내 파일 플레이어와 같은 설정을 쓴다 (lib/play-order.ts)
  const [playMode, setPlayMode] = useState<PlayMode>("sequential");
  const playModeRef = useRef<PlayMode>("sequential");
  useEffect(() => {
    const saved = loadPlayMode();
    if (saved === "sequential") return; // 처음 값과 같으면 바꿀 것 없음
    playModeRef.current = saved;
    const raf = window.requestAnimationFrame(() => setPlayMode(saved));
    return () => window.cancelAnimationFrame(raf);
  }, []);
  const changePlayMode = (mode: PlayMode) => {
    setPlayMode(mode);
    playModeRef.current = mode;
    setCountdown(null);
    setShuffleNext(null);
    savePlayMode(mode);
  };
  const [embedError, setEmbedError] = useState<YouTubeEmbedErrorInfo | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  /** 랜덤 재생으로 고른 다음 영상 (순차 재생이면 null이고 next를 씀) */
  const [shuffleNext, setShuffleNext] = useState<{ href: string; title: string } | null>(null);
  useLayoutEffect(() => sleepTimer?.registerPlaybackStop(() => {
    (pipPlayerRef.current ?? playerRef.current)?.pauseVideo?.();
    setPlaying(false);
    setCountdown(null);
    setShuffleNext(null);
  }), [sleepTimer]);
  const upNext = shuffleNext ?? sequentialNext;
  const [markersList, setMarkersList] = useState<Marker[]>(markers);
  const [chaptersList, setChaptersList] = useState<Marker[]>(chapters);
  const [activeSegment, setActiveSegment] = useState<Marker | null>(null);

  const [savedLyrics, setSavedLyrics] = useState(() => parseLyrics(lyrics ?? "").text);
  const [lyricsDraft, setLyricsDraft] = useState<string | null>(null);
  const [offsetMs, setOffsetMs] = useState(lyricsOffsetMs);
  const [savedOffsetMs, setSavedOffsetMs] = useState(lyricsOffsetMs);
  // 작은 창에서 넘어간 영상의 재생 화면으로 돌아오면 끊기지 않게 같은 플레이어를 이어 쓰므로, 그때 받은 가사·구간·챕터로 한 번 맞춘다
  const [waitingFullProps, setWaitingFullProps] = useState(queueOnly);
  if (waitingFullProps && !queueOnly) {
    setWaitingFullProps(false);
    setMarkersList(markers);
    setChaptersList(chapters);
    setSavedLyrics(parseLyrics(lyrics ?? "").text);
    setOffsetMs(lyricsOffsetMs);
    setSavedOffsetMs(lyricsOffsetMs);
    if (durationSec) setDuration(durationSec);
  }

  const parsedLyrics = useMemo(() => {
    try {
      return parseLyrics(lyricsDraft ?? savedLyrics);
    } catch {
      return { format: "plain" as const, text: lyricsDraft ?? savedLyrics, cues: [] };
    }
  }, [lyricsDraft, savedLyrics]);

  const reactions = useMediaReactions(mediaId, !mini, currentTime, playing);

  const activeCueIndex = useMemo(
    () => (parsedLyrics.cues.length > 0 ? activeLyricIndex(parsedLyrics.cues, currentTime, offsetMs) : -1),
    [parsedLyrics.cues, currentTime, offsetMs],
  );
  /** 화면 속 화면 창 아래에 띄울 지금 가사 줄 */
  const currentCue = activeCueIndex >= 0 && parsedLyrics.cues[activeCueIndex]?.text ? parsedLyrics.cues[activeCueIndex] : null;

  // 작은 창에서는 다른 화면을 보는 중이므로 화면을 옮기지 않고 작은 창 안에서 다음 영상을 튼다 (재생 이벤트 안에서 읽음)
  const miniRef = useRef(mini);
  const onMiniStepRef = useRef(onMiniStep);
  const onQueuedNextRef = useRef(onQueuedNext);
  useEffect(() => {
    miniRef.current = mini;
    onMiniStepRef.current = onMiniStep;
    onQueuedNextRef.current = onQueuedNext;
  }, [mini, onMiniStep, onQueuedNext]);

  useEffect(() => {
    onPlaybackChange?.(mediaId, playing, listQuery);
  }, [onPlaybackChange, mediaId, playing, listQuery]);

  // 랜덤 재생 기록: 이 목록에서 지금 영상을 본 것으로 남긴다 (내 파일 플레이어와 같은 기록)
  useEffect(() => {
    if (listQuery !== undefined) markPlayed(listQuery, mediaId);
  }, [listQuery, mediaId]);

  /** 랜덤 재생으로 갈 영상: 목록에서 이번 탭에서 아직 안 본 영상 하나 */
  const pickShuffleTarget = useCallback(async () => {
    const queue = await fetchPlayQueue({ listQuery: listQuery ?? "", id: mediaId });
    const item = queue && pickShuffleItem(queue.items, mediaId, queue.listQuery);
    return item ? { href: `/play/${item.id}${queue.listQuery}`, title: item.title } : null;
  }, [listQuery, mediaId]);

  /** 재생 화면에서 랜덤 재생으로 끝났을 때: 목록에서 안 본 영상 하나를 골라 카운트다운 뒤 그 재생 화면으로 */
  // (유튜브 재생 이벤트 안에서 부르므로 ref에 담아 둔다; 실제 할당은 아래 attachPip 뒤 useEffect에서)
  const queueShuffleNextRef = useRef<() => Promise<void>>(async () => {});

  const pauseForShortsRef = useRef(pauseForShorts);
  useLayoutEffect(() => {
    pauseForShortsRef.current = pauseForShorts;
    if (pauseForShorts) activePlayer()?.pauseVideo?.();
  }, [pauseForShorts]);

  // 재생 페이지 진입 시 상단 플레이어 위치부터 보이도록 스크롤을 최상단으로 맞춘다
  // (작은 창에서 다른 영상으로 바뀔 때는 보던 화면을 그대로 둔다)
  useLayoutEffect(() => {
    if (mini || typeof window === "undefined" || window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const raf = window.requestAnimationFrame(() => {
      if (!window.location.hash) {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [mediaId, mini]);

  useEffect(() => {
    latestProgressRef.current = { currentTime, duration };
  }, [currentTime, duration]);

  const saveProgress = useCallback((useBeacon = false) => {
    const viewing = viewingRef.current;
    if (!trackProgress || playback.kind !== "youtube" || viewing?.id !== mediaId) return;
    const livePlayer = pipPlayerRef.current ?? playerRef.current;
    const pos = livePlayer?.getCurrentTime?.() ?? latestProgressRef.current.currentTime;
    const dur = livePlayer?.getDuration?.() || latestProgressRef.current.duration;
    if (!dur || !Number.isFinite(dur) || dur <= 0) return;

    lastSavedAtRef.current = Date.now();
    const payload = JSON.stringify({ position: pos, duration: dur, startedAt: viewing.startedAt });
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon(`/api/progress/${mediaId}`, new Blob([payload], { type: "text/plain" }));
    } else {
      fetch(`/api/progress/${mediaId}`, { method: "POST", body: payload, keepalive: true }).catch(() => {});
    }
  }, [mediaId, playback.kind, trackProgress]);

  const youtubeId = playback.kind === "youtube" ? playback.videoId : null;
  // 시작 위치·자동 재생은 처음 만들 때 한 번만 쓴다. 작은 창에서 재생 화면으로 돌아오면 저장된 위치·주소가 바뀌어 넘어오는데,
  // 그 값으로 플레이어를 다시 만들면 보던 곳에서 끊긴다. (startAt이 새로 오면 공통 플레이어가 key를 바꿔 새로 만든다)
  const initialStartRef = useRef(Math.max(0, startAt ?? Math.floor(resumeFrom ?? 0)));
  const initialAutoPlayRef = useRef(autoPlay);
  const initialSeekHandledRef = useRef(false);

  /**
   * 플레이어 이벤트 처리기를 만든다 (본 화면, 화면 속 화면 창, 넘겨받은 PiP 세션 공용).
   * isActive()가 false인 동안(창이 열려 멈춰 둔 본 화면 플레이어)은 재생 이벤트를 무시한다.
   */
  const makePlayerHandlers = useCallback((YT: YTNamespace, startSeconds: number, autoPlayOnce: boolean, isActive: () => boolean, onEmbedError: (code?: number) => void) => {
    let stopped = false;
    let pollTimer: number | null = null;
    let clearedOnApiChange = false;
    let clearedOnFirstPlay = false;
    let endedHandled = false;
    const clearPoll = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };
    const live = () => !stopped && isActive();

    const handlers: YouTubePlayerHandlers = {
      onReady: player => {
        if (stopped) return;
        clearYouTubeCaptions(player);
        const reportedDuration = player.getDuration?.();
        if (Number.isFinite(reportedDuration) && reportedDuration > 0) {
          setDuration(reportedDuration);
        }
        if (!isActive()) return;
        if (pauseForShortsRef.current) player.pauseVideo?.();
        else if (autoPlayOnce && !sleepTimer?.blocksContinuation()) player.playVideo?.();
      },
      onApiChange: player => {
        if (stopped || clearedOnApiChange) return;
        clearedOnApiChange = true;
        clearYouTubeCaptions(player);
      },
      onStateChange: (state, player) => {
        if (!live()) {
          clearPoll();
          return;
        }
        const isPlaying = state === (YT.PlayerState?.PLAYING ?? 1);
        if (isPlaying && pauseForShortsRef.current) {
          player.pauseVideo?.();
          setPlaying(false);
          return;
        }
        if (isPlaying && sleepTimer?.playbackStarted() === false) return;
        setPlaying(isPlaying);
        if (isPlaying) {
          endedHandled = false;
          if (viewingRef.current?.id !== mediaId) viewingRef.current = { id: mediaId, startedAt: Date.now() };
          if (!clearedOnFirstPlay) {
            clearedOnFirstPlay = true;
            clearYouTubeCaptions(player);
            if (!initialSeekHandledRef.current) {
              initialSeekHandledRef.current = true;
              if (!Number.isInteger(startSeconds)) player.seekTo?.(startSeconds, true);
            }
          }
          setCountdown(null);
          setShuffleNext(null);
          const reportedDuration = player.getDuration?.();
          if (Number.isFinite(reportedDuration) && reportedDuration > 0) {
            setDuration(reportedDuration);
          }
          clearPoll();
          pollTimer = window.setInterval(() => {
            if (sleepTimer?.checkDeadline()) return;
            const time = player.getCurrentTime?.() ?? 0;
            setCurrentTime(time);
            if (Date.now() - lastSavedAtRef.current > PROGRESS_SAVE_INTERVAL_MS) {
              saveProgress();
            }
          }, 400);
        } else {
          clearPoll();
          const time = player.getCurrentTime?.() ?? 0;
          setCurrentTime(time);
          if (state === (YT.PlayerState?.PAUSED ?? 2) || state === (YT.PlayerState?.ENDED ?? 0)) {
            saveProgress(true);
          }
          if (state === (YT.PlayerState?.ENDED ?? 0)) {
            if (endedHandled) return;
            endedHandled = true;
            if (sleepTimer?.trackEnded()) return;
            const mode = playModeRef.current;
            const away = pipOpenRef.current || document.visibilityState === "hidden";
            if (mode === "repeat" && !pauseForShortsRef.current) {
              player.seekTo?.(0, true);
              player.playVideo?.();
            } else if (!pauseForShortsRef.current && onQueuedNextRef.current?.()) {
              return;
            } else if ((mode === "sequential" || mode === "shuffle") && miniRef.current) {
              onMiniStepRef.current?.(mode === "shuffle" ? "shuffle" : "next", true);
            } else if (mode === "sequential" && nextRef.current) {
              if (away) routerRef.current.push(continuationHref(nextRef.current.href));
              else setCountdown(5);
            } else if (mode === "shuffle") {
              void queueShuffleNextRef.current();
            }
          }
        }
      },
      onError: code => {
        if (!live()) return;
        setPlaying(false);
        clearPoll();
        onEmbedError(code);
      },
    };
    return {
      handlers,
      stop: () => {
        stopped = true;
        clearPoll();
      },
    };
  }, [mediaId, saveProgress, setCountdown, setShuffleNext, sleepTimer]);

  /**
   * host 안에 유튜브 플레이어를 만든다 (본 화면, 화면 속 화면 창 모두).
   * setHandlers로 다음 영상으로 넘어갈 때 기존 iframe 플레이어를 파괴하지 않고 이벤트 처리기만 갈아끼울 수 있다.
   */
  const createPlayer = useCallback((YT: YTNamespace, doc: Document, host: HTMLElement, startSeconds: number, autoPlayOnce: boolean, isActive: () => boolean, onEmbedError: (code?: number) => void) => {
    const mount = doc.createElement("div");
    host.replaceChildren(mount);
    const shouldAutoPlay = autoPlayOnce && isActive() && !pauseForShortsRef.current && !sleepTimer?.blocksContinuation();
    const initial = makePlayerHandlers(YT, startSeconds, autoPlayOnce, isActive, onEmbedError);
    let activeHandlers: YouTubePlayerHandlers | null = initial.handlers;
    let stopHandlers = initial.stop;
    const player = new YT.Player(mount, {
      host: "https://www.youtube-nocookie.com",
      videoId: youtubeId ?? "",
      playerVars: {
        autoplay: shouldAutoPlay ? 1 : 0,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        cc_load_policy: 0,
        iv_load_policy: 3,
        start: Math.max(0, Math.floor(startSeconds)),
      },
      events: {
        onReady: event => activeHandlers?.onReady?.(event.target),
        onApiChange: event => activeHandlers?.onApiChange?.(event.target),
        onStateChange: event => activeHandlers?.onStateChange?.(event.data, event.target),
        onError: event => activeHandlers?.onError?.(event?.data),
      },
    });
    return {
      player,
      setHandlers: (nextHandlers: { handlers: YouTubePlayerHandlers; stop: () => void } | null) => {
        stopHandlers();
        if (nextHandlers) {
          activeHandlers = nextHandlers.handlers;
          stopHandlers = nextHandlers.stop;
        } else {
          activeHandlers = null;
          stopHandlers = () => {};
        }
      },
      stop: () => {
        stopHandlers();
        activeHandlers = null;
        try {
          player.destroy();
        } catch {
          // ignore YouTube iframe teardown errors
        }
      },
    };
  }, [youtubeId, makePlayerHandlers, sleepTimer]);

  // ── 화면 속 화면 (PC 크롬·엣지의 문서 화면 속 화면) ──────────────────────
  // 유튜브 iframe은 다른 창으로 옮기면 처음부터 다시 불러와지므로, 창에 플레이어를 새로 띄워 보던 시간부터 잇고 본 화면 플레이어는 멈춘다.
  // 유튜브 -> 유튜브 전환 시에는 이미 열린 /yt-pip.html iframe과 YT.Player를 그대로 재사용해 자동재생이 끊기지 않게 한다.
  // 창을 닫으면 본 화면이 창에서 본 시간부터 이어 튼다
  const pipSupported = useSyncExternalStore(subscribeNothing, () => documentPip() !== undefined, () => false);
  const isSecureContext = useSyncExternalStore(subscribeNothing, () => window.isSecureContext, () => true);
  const canShowPipButton = playback.kind === "youtube" && !embedError;
  const [pip, setPip] = useState<{ win: Window; layer: HTMLDivElement } | null>(null);
  const pipRef = useRef<{ win: Window; detach: () => void; park: () => ParkedPipSession | undefined } | null>(null);
  /** 작은 창의 닫기 버튼으로 끝낼 때는 창을 다음 플레이어에 넘기지 않고 바로 닫는다 */
  const closingRef = useRef(false);
  const playingRef = useRef(playing);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  const attachPip = useCallback((win: Window, startSeconds: number, autoPlayOnce: boolean, reusableSession?: YouTubePipSession) => {
    pipOpenRef.current = true;
    playerRef.current?.pauseVideo?.();
    win.document.title = titleRef.current || document.title;

    let detached = false;
    let ready = Boolean(reusableSession);
    let session: YouTubePipSession | null = reusableSession ?? null;

    const cleanupCommon = () => {
      detached = true;
      win.removeEventListener("pagehide", onClosed);
      pipPlayerRef.current = null;
      pipRef.current = null;
      pipOpenRef.current = false;
    };
    const park = (): ParkedPipSession | undefined => {
      cleanupCommon();
      if (!ready || !session) return undefined;
      session.setHandlers(null);
      const parked = session;
      session = null;
      return { kind: "youtube", data: parked, destroy: parked.destroy };
    };
    const detach = () => {
      cleanupCommon();
      const target = session;
      session = null;
      target?.destroy();
    };
    function onClosed() {
      // 창이 닫힐 때는 창 안 플레이어가 이미 없을 수 있어 마지막으로 받은 시간·재생 상태를 쓴다
      const time = latestProgressRef.current.currentTime;
      const resume = playingRef.current && !pauseForShortsRef.current && !sleepTimer?.blocksContinuation();
      initialSeekHandledRef.current = true;
      detach();
      setPip(null);
      const main = playerRef.current;
      main?.seekTo?.(time, true);
      if (resume) main?.playVideo?.();
    }
    win.addEventListener("pagehide", onClosed);

    if (reusableSession && youtubeId) {
      const start = Math.max(0, Math.floor(startSeconds));
      const nextHandlers = makePlayerHandlers(reusableSession.yt, start, false, () => !detached, () => win.close());
      reusableSession.setHandlers(nextHandlers);
      pipPlayerRef.current = reusableSession.player;
      const shouldPlay = autoPlayOnce && !pauseForShortsRef.current && !sleepTimer?.blocksContinuation();
      if (shouldPlay) {
        if (typeof reusableSession.player.loadVideoById === "function") {
          reusableSession.player.loadVideoById({ videoId: youtubeId, startSeconds: start });
        } else {
          reusableSession.player.cueVideoById?.({ videoId: youtubeId, startSeconds: start });
          reusableSession.player.playVideo?.();
        }
      } else {
        reusableSession.player.cueVideoById?.({ videoId: youtubeId, startSeconds: start });
      }
      pipRef.current = { win, detach, park };
      setPip({ win, layer: reusableSession.layer });
      return;
    }

    // 화면 속 화면 창은 주소가 about:blank라 그 안에서 바로 유튜브를 띄우면 출처 정보가 없어 오류 153이 난다.
    // 이 사이트의 빈 페이지(public/yt-pip.html)를 틀로 넣고 그 안에 띄운다
    const frame = win.document.createElement("iframe");
    frame.className = "yt-pip-host";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    const loaded = new Promise<Window>((resolve, reject) => {
      frame.addEventListener("load", () => (frame.contentWindow ? resolve(frame.contentWindow) : reject(new Error("no frame"))), { once: true });
      frame.addEventListener("error", reject, { once: true });
    });
    frame.src = new URL("/yt-pip.html", window.location.href).href;
    const layer = win.document.createElement("div");
    layer.className = "pip-lyrics-layer";
    win.document.body.replaceChildren(frame, layer);

    loaded
      .then(frameWin => loadYouTubeIframeApi(undefined, frameWin).then(YT => ({ YT, frameWin })))
      .then(({ YT, frameWin }) => {
        if (detached) return;
        // 창에서만 막히면 창을 닫고 본 화면으로
        const created = createPlayer(YT, frameWin.document, frameWin.document.body, startSeconds, autoPlayOnce, () => !detached, () => win.close());
        const base = makePlayerHandlers(YT, startSeconds, autoPlayOnce, () => !detached, () => win.close());
        created.setHandlers({
          handlers: {
            ...base.handlers,
            onReady: player => {
              ready = true;
              base.handlers.onReady?.(player);
            },
          },
          stop: base.stop,
        });
        session = {
          yt: YT,
          player: created.player,
          layer,
          setHandlers: created.setHandlers,
          destroy: created.stop,
        };
        pipPlayerRef.current = created.player;
      })
      .catch(() => { if (!detached) win.close(); });
    pipRef.current = { win, detach, park };
    setPip({ win, layer });
  }, [createPlayer, makePlayerHandlers, sleepTimer, youtubeId]);

  useEffect(() => {
    queueShuffleNextRef.current = async () => {
      const target = await pickShuffleTarget();
      if (!target || playModeRef.current !== "shuffle" || sleepTimer?.blocksContinuation()) return;
      // 고르는 사이 다른 화면으로 갔으면 작은 창에서 바로 넘어간다
      if (miniRef.current) return onMiniStepRef.current?.("shuffle", true);
      if (pipOpenRef.current || document.visibilityState === "hidden") {
        routerRef.current.push(continuationHref(target.href));
        return;
      }
      setShuffleNext(target);
      setCountdown(5);
    };
  }, [pickShuffleTarget, setCountdown, setShuffleNext, sleepTimer]);

  const togglePip = useCallback(() => {
    if (pipRef.current) {
      closingRef.current = true;
      pipRef.current.win.close();
      return;
    }
    closingRef.current = false;
    if (playback.kind !== "youtube" || embedError) return;
    const pipApi = documentPip();
    if (!pipApi) {
      onMinimize?.();
      if (!window.isSecureContext) {
        toast(
          onMinimize
            ? "HTTP 주소에서는 브라우저 밖 화면 속 화면이 제한되어 보관함 안의 작은 창으로 재생합니다. (localhost 또는 HTTPS에서 독립 창 지원)"
            : "HTTP 주소에서는 브라우저 밖 화면 속 화면이 제한됩니다. localhost 또는 HTTPS 주소에서 사용해 주세요.",
          "info",
        );
      } else {
        toast(
          onMinimize
            ? "이 브라우저에서는 보관함 안의 작은 창으로 재생합니다."
            : "이 브라우저에서는 유튜브 화면 속 화면을 지원하지 않습니다.",
          "info",
        );
      }
      return;
    }
    const startSeconds = playerRef.current?.getCurrentTime?.() ?? latestProgressRef.current.currentTime;
    const resume = playingRef.current;
    openDocPipWindow({ width: 480, height: 270 })
      .then(win => attachPip(win, startSeconds, resume))
      .catch(() => {
        onMinimize?.();
        if (onMinimize) toast("화면 속 화면을 열지 못해 보관함 안의 작은 창으로 재생합니다.", "info");
      });
  }, [attachPip, embedError, playback.kind, onMinimize, toast]);

  useEffect(() => {
    if (!registerPip || mini || !pipSupported || playback.kind !== "youtube" || embedError) return;
    registerPip(togglePip, !!pip);
    return () => registerPip(null);
  }, [registerPip, mini, pipSupported, playback.kind, embedError, togglePip, pip]);

  useEffect(() => {
    if (!registerFullscreen || mini || playback.kind !== "youtube" || embedError) return;
    registerFullscreen(() => {
      const host = hostRef.current;
      const unavailable = () => toast("전체화면을 열 수 없습니다. YouTube 플레이어의 전체화면 버튼을 이용해 주세요.", "info");
      if (!host?.requestFullscreen) return unavailable();
      host.requestFullscreen().catch(unavailable);
    });
    return () => registerFullscreen(null);
  }, [registerFullscreen, mini, playback.kind, embedError, toast]);

  // 이전 영상을 화면 속 화면으로 보던 중이면 그 창을 받아 이어 튼다 (본 화면 플레이어보다 먼저 받아야 본 화면이 자동 재생하지 않음)
  useEffect(() => {
    if (!youtubeId) return;
    const parked = takeParkedPipEntry();
    if (!parked) return;
    const reusable = parked.session?.kind === "youtube" ? (parked.session.data as YouTubePipSession) : undefined;
    if (parked.session && !reusable) {
      try { parked.session.destroy(); } catch {}
    }
    attachPip(parked.win, initialStartRef.current, true, reusable);
  }, [youtubeId, attachPip]);

  // 본 화면 플레이어
  useEffect(() => {
    if (!youtubeId) return;
    let disposed = false;
    let created: { player: YTPlayerInstance; stop: () => void } | null = null;

    loadYouTubeIframeApi()
      .then(YT => {
        if (disposed || !hostRef.current) return;
        created = createPlayer(YT, document, hostRef.current, initialStartRef.current, initialAutoPlayRef.current, () => !pipOpenRef.current,
          code => setEmbedError(describeYouTubeEmbedError(code)));
        playerRef.current = created.player;
      })
      .catch(() => {
        if (!disposed) {
          setEmbedError({
            code: null,
            reason: "unknown",
            retryable: true,
            message: "YouTube 플레이어를 불러오지 못했습니다. 원본 링크에서 시청하거나 파일로 소장할 수 있습니다.",
          });
        }
      });

    return () => {
      disposed = true;
      saveProgress(true);
      created?.stop();
      playerRef.current = null;
    };
  }, [mediaId, youtubeId, retryNonce, saveProgress, createPlayer]);

  // 플레이어가 사라질 때(다른 영상으로 바뀜 등) 창은 다음 플레이어에 넘긴다. 위 effect보다 뒤에 두어 진행률을 창 플레이어 기준으로 먼저 저장한다
  useEffect(() => () => {
    const entry = pipRef.current;
    if (!entry) return;
    if (closingRef.current) {
      entry.detach();
      entry.win.close();
      return;
    }
    const parkedSession = entry.park();
    if (parkedSession) {
      parkPipWindow(entry.win, parkedSession);
    } else {
      entry.detach();
      parkPipWindow(entry.win);
    }
  }, []);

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
      activePlayer()?.pauseVideo?.();
      const raf = window.requestAnimationFrame(() => setActiveSegment(null));
      return () => window.cancelAnimationFrame(raf);
    }
  }, [activeSegment, currentTime, playing]);

  // 재생 완료 후 다음 영상 카운트다운
  useEffect(() => {
    if (countdown === null || !upNext) return;
    if (mini) {
      // 카운트다운 중에 다른 화면으로 갔으면 화면은 그대로 두고 작은 창에서 바로 넘어간다
      const timer = window.setTimeout(() => {
        if (sleepTimer?.blocksContinuation()) return;
        setCountdown(null);
        setShuffleNext(null);
        onMiniStepRef.current?.(shuffleNext ? "shuffle" : "next", true);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (pip || document.visibilityState === "hidden") {
      if (!sleepTimer?.blocksContinuation()) router.push(continuationHref(upNext.href));
      return;
    }
    if (countdown <= 0) {
      if (!sleepTimer?.blocksContinuation()) router.push(continuationHref(upNext.href));
      return;
    }
    const timer = window.setTimeout(() => setCountdown(c => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, upNext, router, mini, pip, shuffleNext, sleepTimer]);

  const getCurrentTime = useCallback(() => {
    return activePlayer()?.getCurrentTime?.() ?? currentTime;
  }, [currentTime]);

  const seekTo = useCallback((seconds: number, autoPlay = false) => {
    const target = Math.max(0, seconds);
    activePlayer()?.seekTo?.(target, true);
    if (autoPlay) activePlayer()?.playVideo?.();
    setCurrentTime(target);
  }, []);

  const togglePlay = useCallback(() => {
    if (playback.kind !== "youtube" || embedError) return;
    if (playing) {
      activePlayer()?.pauseVideo?.();
    } else {
      activePlayer()?.playVideo?.();
    }
  }, [embedError, playback.kind, playing]);

  const goPrev = useCallback(() => {
    if (!prev) return;
    saveProgress(true);
    router.push(continuationHref(prev.href));
  }, [prev, router, saveProgress]);

  const goNext = useCallback(() => {
    if (onQueuedNext?.()) return;
    if (playModeRef.current === "shuffle") {
      void pickShuffleTarget().then(target => {
        if (!target) return;
        saveProgress(true);
        router.push(continuationHref(target.href));
      });
      return;
    }
    if (!sequentialNext) return;
    saveProgress(true);
    router.push(continuationHref(sequentialNext.href));
  }, [sequentialNext, onQueuedNext, pickShuffleTarget, router, saveProgress]);

  // 화면 속 화면 창의 이전·다음: 작은 창이면 작은 창 버튼과, 재생 화면이면 버튼 줄과 같게 넘긴다 (랜덤 재생이면 다음은 무작위).
  // 화면이 바뀌어도 창은 다음 플레이어가 이어 받는다
  const pipShuffle = playMode === "shuffle";
  const pipPrev = () => (mini ? onMiniStep?.("prev") : goPrev());
  const pipNext = async () => {
    if (mini) return onMiniStep?.(pipShuffle ? "shuffle" : "next");
    if (!pipShuffle || hasQueuedNext) return goNext();
    const target = await pickShuffleTarget();
    if (!target) return;
    saveProgress(true);
    router.push(continuationHref(target.href));
  };

  // 이전(Shift+P) / 다음(Shift+N) 영상 키보드 단축키 (작은 창일 땐 보고 있는 화면을 옮기지 않게 끔)
  useEffect(() => {
    if (mini) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('dialog, [role="dialog"][aria-modal="true"]')) return;
      if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.shiftKey && (e.key === "N" || e.key === "n")) {
        goNext();
      } else if (e.shiftKey && (e.key === "P" || e.key === "p")) {
        goPrev();
      } else if (e.key === "i" || e.key === "I") {
        togglePip(); // 내 파일 영상과 같은 화면 속 화면 단축키
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrev, mini, togglePip]);

  const showFallbackCard = playback.kind === "external-page" || Boolean(embedError);
  const externalHostname = playback.kind === "external-page" ? playback.hostname : "youtube.com";
  const hasScenes = !showFallbackCard || Boolean(parsedLyrics.text || canEditLyrics);
  const hasMobileSettings = Boolean(header || poster || (!showFallbackCard && (shareScene || canShowPipButton || canUpgrade)));

  const returnToVideo = () => {
    if (onRestoreMini?.()) return;
    saveProgress(true);
    router.push(`/play/${mediaId}${listQuery ?? ""}`);
  };

  const canSwipe = !mini && !pip && !showFallbackCard;
  const canGoNext = Boolean(sequentialNext || hasQueuedNext || (!showFallbackCard && pipShuffle));
  const trackGestures = {
    mediaKey: mediaId,
    previous: prev ? goPrev : undefined,
    next: canGoNext ? goNext : undefined,
    minimize: onMinimize,
  };
  usePlayerGestures(gripRef, {
    enabled: canSwipe,
    ...trackGestures,
    seek: delta => {
      const player = playerRef.current;
      const length = player?.getDuration?.();
      if (player && length && Number.isFinite(length)) seekTo(Math.min(length, player.getCurrentTime() + delta));
    },
    hold: () => {
      const player = playerRef.current;
      if (!playing || !player?.getPlaybackRate || !player.setPlaybackRate || !player.getAvailablePlaybackRates?.().includes(2)) return;
      return beginTemporaryPlaybackRate(player.getPlaybackRate.bind(player), player.setPlaybackRate.bind(player));
    },
  });
  usePlayerGestures(gestureHeaderRef, { enabled: canSwipe && Boolean(header), ...trackGestures });
  usePlayerGestures(miniTitleRef, { enabled: mini, mediaKey: mediaId, restore: returnToVideo });

  // 작은 창과 재생 화면을 오가도 유튜브 iframe이 다시 만들어지지 않도록 .stage는 늘 같은 자리에 두고, 그 뒤의 형제만 바꾼다
  return (
    <div className={`${styles.wrap}${mini ? ` ${styles.mini}` : ""}`}>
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
                {embedError?.message ?? "이 사이트의 영상은 원본 페이지에서 재생되거나 파일로 내려받아 아카이브에서 재생할 수 있습니다."}
              </p>
              <div className={styles.fallbackActions}>
                <a href={playback.sourceUrl} target="_blank" rel="noreferrer" className="btn btn-primary">
                  <Icon name="externalLink" size={16} />
                  원본 사이트에서 재생
                </a>
                {embedError?.retryable && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setEmbedError(null);
                      setRetryNonce(n => n + 1);
                    }}
                  >
                    <Icon name="rotateCw" size={16} />
                    다시 시도
                  </button>
                )}
                {canUpgrade && <UpgradeToLocalButton mediaId={mediaId} />}
              </div>
            </div>
          </div>
        ) : (
          <div ref={hostRef} className={styles.iframeHost} aria-label={`${title} YouTube 플레이어`} />
        )}

        {pip && !showFallbackCard && (
          <div className={styles.pipAway} role="status">
            <Icon name="pictureInPicture" size={mini ? 18 : 28} />
            <strong>화면 속 화면에서 재생 중</strong>
            {!mini && <span>창을 닫으면 여기서 이어서 재생합니다</span>}
            {!mini && <button type="button" className="btn btn-primary btn-sm" onClick={togglePip}>여기서 보기</button>}
          </div>
        )}
        {pip && createPortal(
          <>
            {currentCue && (
              <div className="player-current-lyrics" aria-label="현재 재생 가사">
                <p className="player-current-lyrics-text">{currentCue.text}</p>
              </div>
            )}
            {/* 마우스가 창 안에 있을 때만 보인다 (globals.css .pip-nav) */}
            <div className="pip-nav">
              <button type="button" className="pip-nav-btn is-prev" onClick={pipPrev} disabled={mini ? pauseForShorts : !prev} aria-label="이전 영상" title={!mini && prev ? `이전 영상: ${prev.title}` : "이전 영상"}>
                <Icon name="skipBackSolid" size={18} />
              </button>
              <button type="button" className="pip-nav-btn is-next" onClick={() => void pipNext()} disabled={mini ? pauseForShorts : !sequentialNext && !pipShuffle && !hasQueuedNext} aria-label="다음 영상" title={pipShuffle ? "랜덤 영상" : !mini && next ? `다음 영상: ${next.title}` : !mini && loopFirst ? `처음 영상으로: ${loopFirst.title}` : "다음 영상"}>
                <Icon name="skipForwardSolid" size={18} />
              </button>
            </div>
          </>,
          pip.layer,
        )}

        {!mini && <ReactionOverlay items={reactions.floating} />}

        {countdown !== null && upNext && !mini && (
          <div className={styles.autoNextOverlay} role="status" aria-live="polite">
            <span className={styles.autoNextTitle}>{countdown}초 후 {shuffleNext ? "랜덤 영상" : "다음 영상"}</span>
            <span className={styles.autoNextName}>{upNext.title}</span>
            <div className={styles.autoNextBtns}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => router.push(continuationHref(upNext.href))}>
                지금 재생
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setCountdown(null); setShuffleNext(null); }}>
                취소
              </button>
            </div>
          </div>
        )}
      </div>

      {!mini && !showFallbackCard && <div className={`external-mobile-playback ${styles.wideTouchControls}`}>
        <div ref={gripRef} className="external-playback-grip" aria-hidden="true"><span /></div>
        <MobilePlayerSheet minimize={onMinimize}>
          <button type="button" className="btn btn-secondary" onClick={goPrev} disabled={!prev}>이전 영상</button>
          <button type="button" className="btn btn-primary" onClick={togglePlay}>{playing ? "일시 정지" : "재생"}</button>
          <button type="button" className="btn btn-secondary" onClick={goNext} disabled={!canGoNext}>다음 영상</button>
          {canShowPipButton && <button type="button" className="btn btn-ghost" onClick={togglePip}>화면 속 화면</button>}
        </MobilePlayerSheet>
      </div>}

      {mini ? (
        <div className="mini-player-controls" aria-label="재생 중인 영상">
          <button type="button" ref={miniTitleRef} className="mini-player-title" onClick={returnToVideo} title="재생 화면으로 돌아가기">
            <span className="sr-only">재생 화면으로 돌아가기 · </span>
            <span className="mini-player-title-text">{title}</span>
            <Icon name="maximize" size={20} />
            <span className="mini-restore-label">확대</span>
          </button>
          {/* 이전·다음도 화면은 그대로 두고 작은 창에서 바꿔 튼다 (내 파일 작은 창과 같게, 랜덤이면 다음은 무작위) */}
          <button type="button" className="icon-btn" onClick={() => onMiniStep?.("prev")} disabled={pauseForShorts} aria-label="이전 곡 재생" title="이전 곡 재생"><Icon name="skipBackSolid" size={18} /></button>
          <button type="button" className="icon-btn mini-player-play" onClick={togglePlay} disabled={pauseForShorts || showFallbackCard} aria-label={playing ? "일시정지" : "재생"} title={pauseForShorts ? "쇼츠를 보는 동안 일시정지" : undefined}><Icon name={playing ? "pauseSolid" : "play"} size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => onMiniStep?.(playMode === "shuffle" ? "shuffle" : "next")} disabled={pauseForShorts} aria-label="다음 곡 재생" title="다음 곡 재생"><Icon name="skipForwardSolid" size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => { closingRef.current = true; saveProgress(true); onCloseMini?.(); }} aria-label="재생 종료"><Icon name="x" size={18} /></button>
          {!showFallbackCard && sleepTimer && <SleepTimerControl session={sleepTimer} mini />}
        </div>
      ) : (<>
      <div className={styles.controlsBar} role="group" aria-label="재생 컨트롤">
        <div className={styles.controlsGroup}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={goPrev}
            disabled={!prev}
            aria-label="이전 영상"
            title={prev ? `이전 영상: ${prev.title} (Shift+P)` : "이전 영상 없음"}
          >
            <Icon name="skipBack" size={16} />
            <span>이전</span>
          </button>
          {playback.kind === "youtube" && !embedError && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={togglePlay}
              aria-label={playing ? "일시 정지" : "재생"}
            >
              <Icon name={playing ? "pause" : "play"} size={15} />
              <span>{playing ? "일시 정지" : "재생"}</span>
            </button>
          )}
          {showFallbackCard && (
            <a className={`btn btn-primary ${styles.mobileOnly}`} href={playback.sourceUrl} target="_blank" rel="noreferrer" aria-label="원본 사이트에서 재생">
              <Icon name="externalLink" size={18} />
            </a>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={goNext}
            disabled={!canGoNext}
            aria-label="다음 영상"
            title={pipShuffle && !showFallbackCard ? "랜덤 영상 (Shift+N)" : next ? `다음 영상: ${next.title} (Shift+N)` : loopFirst ? `처음 영상으로: ${loopFirst.title} (Shift+N)` : "다음 영상 없음"}
          >
            <span>다음</span>
            <Icon name="skipForward" size={16} />
          </button>
          {playback.kind === "youtube" && !embedError && (
            <label className={`player-control ${styles.modeControl}`}>
              <span className="sr-only">재생 순서</span>
              <span className={styles.modeIcon}>
                <Icon name={PLAY_MODE_ICONS[playMode]} size={18} />
              </span>
              <select
                className="input-field player-select"
                value={playMode}
                onChange={e => changePlayMode(e.target.value as PlayMode)}
                title="영상이 끝난 뒤: 멈춤 · 순차 · 반복 · 랜덤 (내 파일 영상과 같은 설정)"
              >
                {(Object.keys(PLAY_MODES) as PlayMode[]).map(mode => {
                  const unavailable = mode === "sequential" && !sequentialNext;
                  return (
                    <option key={mode} value={mode} disabled={unavailable}>
                      {PLAY_MODES[mode]}{unavailable ? " (다음 영상 없음)" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          {showFallbackCard && (
            <button type="button" className={`btn btn-ghost ${styles.mobileOnly}`} aria-label="재생 순서 설정 불가" disabled>
              <Icon name="listVideo" size={18} />
            </button>
          )}
          <button
            type="button"
            className={`btn btn-ghost ${styles.mobileOnly}`}
            aria-label="재생 설정"
            aria-expanded={settingsOpen}
            aria-controls={settingsId}
            disabled={!hasMobileSettings}
            onClick={() => setSettingsOpen(open => !open)}
          >
            <Icon name="settings" size={18} />
          </button>
        </div>

        <div id={settingsId} className={styles.statusActions} data-open={settingsOpen}>
          {header && <div className={styles.mobileOnly}><FocusModeButton close={() => setSettingsOpen(false)} /></div>}
          {!showFallbackCard && sleepTimer && <SleepTimerControl session={sleepTimer} />}
          {poster && (
            <div className={styles.mobileOnly}>
              <AmbientLevelSelect level={ambientLevel} />
            </div>
          )}
          {shareScene && playback.kind === "youtube" && !embedError && (
            <ShareSceneButton
              mediaId={mediaId}
              title={shareScene.title}
              origin={shareScene.origin}
              getTime={getCurrentTime}
            />
          )}
          {canShowPipButton && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-pressed={pip !== null}
              onClick={togglePip}
              title={pipSupported
                ? "화면 속 화면 (I)"
                : !isSecureContext
                  ? "화면 속 화면 (I) · HTTP 주소에서는 보관함 안 작은 창으로 재생"
                  : "화면 속 화면 (I) · 보관함 안 작은 창으로 재생"}
            >
              <Icon name="pictureInPicture" size={16} />
              {pip ? "화면 속 화면 닫기" : "화면 속 화면"}
            </button>
          )}
          {!showFallbackCard && canUpgrade && (
            <div className={header ? styles.desktopUpgrade : undefined}>
              <UpgradeToLocalButton mediaId={mediaId} compact />
            </div>
          )}
        </div>
      </div>

      <div className={styles.statusStrip}>
        <span className={styles.statusInfo}>
          <Icon name="link" size={14} />
          링크 스트리밍 모드 · 로컬 디스크 용량 0
        </span>
      </div>

      {header && <div className={styles.header} ref={gestureHeaderRef}>{header}</div>}
      <PlaybackTabs mediaId={mediaId} hasLyrics={Boolean(parsedLyrics.text)} hasScenes={hasScenes} setSettingsOpen={setSettingsOpen} />

      <div className={styles.scenePanels} data-play-panel="scenes">
        {playback.kind === "youtube" && !embedError && duration > 0 && (bookmarkUserId || chaptersList.length > 0 || markersList.length > 0 || reactions.buckets.length > 0) && (
          <div className={styles.sceneBarSlot}>
            <SceneBar
              bookmarkKey={bookmarkUserId ? `${bookmarkUserId}:${mediaId}` : undefined}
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
          </div>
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

        {playback.kind === "youtube" && !embedError && (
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
        )}

        {(parsedLyrics.text || canEditLyrics) && (
          <LyricsPanel
            mediaId={mediaId}
            lyrics={parsedLyrics}
            activeIndex={activeCueIndex}
            offsetMs={offsetMs}
            savedOffsetMs={savedOffsetMs}
            onOffsetSaved={setSavedOffsetMs}
            canEdit={canEditLyrics}
            canAutoSync={false}
            onOffsetChange={setOffsetMs}
            onSeek={sec => seekTo(sec, true)}
            title={title}
            duration={duration > 0 ? duration : undefined}
            dirty={lyricsDraft !== null && lyricsDraft !== savedLyrics}
            onLyricsChange={val => {
              setLyricsDraft(val);
              setOffsetMs(0);
            }}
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
      </>)}
    </div>
  );
}
