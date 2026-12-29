"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { blocksShortcut } from "@/lib/shortcut-target";
import ShortcutList, { type Shortcut } from "@/components/ShortcutList";
import { formatDuration } from "@/lib/format-media";
import LyricsPanel from "@/components/LyricsPanel";
import MiniPlayerLyrics from "@/components/MiniPlayerLyrics";
import { useMiniPlayerAccent } from "@/components/useMiniPlayerAccent";
import { AmbientLevelSelect, AmbientLight, useAmbientLevel } from "@/components/PlayerCinema";
import { usePlayerGestures } from "@/components/usePlayerGestures";
import { beginTemporaryPlaybackRate } from "@/lib/player-gestures";
import PlaybackTabs, { openPlaybackPanel } from "@/components/PlaybackTabs";
import FocusModeButton from "@/components/FocusModeButton";
import SleepTimerControl from "@/components/SleepTimerControl";
import type { SleepTimerSession } from "@/lib/sleep-timer";
import PlaybackRecovery, { fetchPlaybackAvailability, probeWhenOnline, type PlaybackRecoveryState } from "@/components/PlaybackRecovery";
import "./local-compact.css";
import SegmentMarkers, { type Marker } from "@/components/SegmentMarkers";
import SceneBar from "@/components/SceneBar";
import ChapterList from "@/components/ChapterList";
import OutfitPanel from "@/components/OutfitPanel";
import type { Outfit } from "@/lib/outfits-shared";
import { activeLyricIndex, lyricsToVtt, parseLyrics } from "@/lib/lyrics";
import { countView } from "@/lib/count-view";
import { AUTO_TRACK_LABEL, AUTO_TRACK_LANG, useAutoSubtitles, type AutoSubtitleStatus } from "@/components/useAutoSubtitles";
import TranscriptPanel from "@/components/TranscriptPanel";
import ShareSceneButton from "@/components/ShareSceneButton";
import FourCutExporter from "@/components/FourCutExporter";
import { ReactionBar, ReactionOverlay, useMediaReactions } from "@/components/ReactionBar";
import type { PreviewInfo } from "@/lib/media-preview";
import type { QueueWindow, QueueWindowItem } from "@/lib/play-queue";
import { continuationHref } from "@/lib/external-media";
import { requestAudioCopy, waitForAudioCopy } from "@/lib/audio-copy-request";
import { createAudioPreloader, serverReachable } from "@/lib/audio-preload";
import { documentPip, openDocPipWindow, parkPipWindow, takeParkedPipWindow } from "@/lib/doc-pip";
import { PLAY_MODES, findQueueStep, isSingleItemList, loadPlayMode, markPlayed, pickShuffleItem, savePlayMode, startShuffleRound, type PlayMode, type QueueStep } from "@/lib/play-order";
import { playVideo } from "@/lib/player-audio";
import { playSilence, sessionPaused, sessionPlaying, sessionStopped, stopSilence } from "@/lib/media-session-hold";
import type { SubtitleSourceLanguage } from "@/lib/subtitle-languages";

export interface SubtitleTrack {
  lang: string;
  label: string;
  src: string;
}

export interface VideoPlayerProps {
  mediaId: string;
  title?: string;
  src: string;
  poster?: string;
  subtitles?: SubtitleTrack[];
  lyrics?: string | null;
  lyricsOffsetMs?: number;
  canEditLyrics?: boolean;
  /** 이어서 재생할 위치(초). 0이면 처음부터 */
  resumeFrom?: number;
  /** 로그인 사용자면 재생 위치를 저장해 다음에 이어서 볼 수 있게 한다 */
  trackProgress?: boolean;
  /** 끝나면 자동으로 넘어갈 다음 영상 (순차 재생) */
  next?: { href: string; title: string } | null;
  /** 지금 보는 목록(보관함 검색 결과·재생목록) 전체. 랜덤 재생이 여기서 고른다 */
  queue?: Omit<QueueWindow, "hasPrevBeyond" | "hasNextBeyond" | "total"> & Partial<Pick<QueueWindow, "hasPrevBeyond" | "hasNextBeyond" | "total">>;
  /** 자동 번역 자막 (lib/auto-subtitles.ts): 만들 수 있는지(받아쓰기·Gemini 연결), 이 사용자가 만들 수 있는지, 지금 상태 */
  autoSubtitles?: { available: boolean; canStart: boolean; status: AutoSubtitleStatus };
  /** 저장된 구간 마커 */
  markers?: Marker[];
  canEditMarkers?: boolean;
  /** 원본에서 가져온 챕터 */
  chapters?: Marker[];
  hasSourceUrl?: boolean;
  /** 탐색 막대 썸네일 미리보기. 없으면 처음 재생할 때 서버에 만들어 달라고 한다 */
  preview?: PreviewInfo | null;
  bookmarkUserId?: string;
  /** 이 시각(초)부터 재생 (검색 결과의 장면 링크 ?t=). 있으면 이어보기 위치보다 먼저 */
  startAt?: number;
  shareScene?: { title: string; origin?: string };
  /** 720p 사본이 이미 있는지. 없으면 처음 재생할 때 서버에 만들어 달라고 한다 (lib/media-transcode.ts) */
  lowQualityReady?: boolean;
  /** 480p 사본: ready = 있음, idle = 없지만 만들 수 있음(720p도 끊기거나 480p를 고르면 그때 만든다), unavailable = 원본이 480p 이하 등 */
  low480Status?: CopyStatus;
  /** 음성만 듣기 소리 파일(`영상이름.audio.m4a`): ready = 있음, idle = 음성만을 켜면 그때 만든다, unavailable = 손님·음악 파일 등 */
  audioOnlyStatus?: CopyStatus;
  /** 원본 화질 표시 ("4K", "1080p"). 화질 선택 목록에 쓴다 */
  originalQuality?: string;
  outfits?: Outfit[];
  isLocalVideo?: boolean;
  outfitArtist?: string;
  outfitAiConfigured?: boolean;
  outfitWebConfigured?: boolean;
  outfitSourceConfigured?: boolean;
  mini?: boolean;
  onCloseMini?: () => void;
  sleepTimer?: SleepTimerSession;
  pauseForShorts?: boolean;
  onPlaybackChange?: (id: string, playing: boolean, listQuery?: string) => void;
  /** 작은 창에서 다음 영상이 유튜브일 때 부름: 재생 화면으로 옮기지 않고 공통 플레이어가 작은 창에서 바로 튼다 (fromId = 이 플레이어의 mediaId) */
  onMiniLinkTarget?: (fromId: string, item: QueueWindowItem, queue: NonNullable<VideoPlayerProps["queue"]>) => void;
  hasQueuedNext?: boolean;
  /** 바로 다음에 틀기로 담아 둔 영상 (소리 파일을 미리 받는다) */
  queuedNext?: QueueWindowItem;
  /** 담아 둔 영상을 목록에서 뺀다 */
  takeQueuedNext?: (fromId: string, id: string) => void;
  registerPip?: (action: (() => void) | null, active?: boolean) => void;
  registerFullscreen?: (action: (() => void) | null) => void;
  onMinimize?: () => void;
  onRestoreMini?: () => boolean;
  /** 소리 파일로 이어 듣는 영상의 재생 화면으로 옮기기 직전에 부름: 그 화면이 이 플레이어를 그대로 이어받아 소리가 끊기지 않는다 */
  onHandoff?: (id: string) => void;
  /** 작은 창이 재생 목록 정보만으로 만든 플레이어 (가사·구간·챕터 없음). 재생 화면에 붙어 이 값이 빠지면 받은 값으로 맞춘다 */
  queueOnly?: boolean;
  /** 영상·장면 막대 바로 아래에 둘 제목·정보·버튼 묶음 (재생 페이지가 만들어 넘김, 작은 창에선 숨김) */
  header?: ReactNode;
}

type QualityPref = "auto" | "original" | "720p" | "480p";
const QUALITY_PREFS: QualityPref[] = ["auto", "original", "720p", "480p"];
/** outfits를 안 넘겼을 때 쓰는 빈 목록. 매번 새 [] 를 쓰면 아래 prop 동기화가 렌더마다 상태를 바꿔 무한 렌더가 난다 (작은 창에서 다음 영상으로 바꿀 때 실제로 남) */
const NO_OUTFITS: Outfit[] = [];
// 자막 배경: 진하게 = 브라우저 기본(검정 80%), 배경 없음은 글자 그림자로 읽히게 (globals.css .video-frame[data-caption-bg])
type CaptionBg = "solid" | "half" | "light" | "none";
const CAPTION_BGS: Record<CaptionBg, string> = { solid: "자막 배경 진하게", half: "자막 배경 보통", light: "자막 배경 연하게", none: "자막 배경 없음" };
const isCaptionBg = (value: unknown): value is CaptionBg => typeof value === "string" && Object.hasOwn(CAPTION_BGS, value);
type LowQualityStatus = "ready" | "pending" | "unavailable";
/** 필요할 때만 만드는 사본(480p·소리 파일): idle = 아직 없지만 만들 수 있음 */
type CopyStatus = LowQualityStatus | "idle";

// 자동 화질: 원본이 이 시간 안에 이만큼 끊기면 720p로 내린다 (위치를 옮긴 직후의 끊김은 세지 않음)
const STALL_WINDOW_MS = 30_000;
const STALLS_TO_DOWNGRADE = 2;
const SEEK_GRACE_MS = 2_000;
// 720p 사본을 만드는 동안 다 됐는지 다시 물어보는 간격
const LOW_QUALITY_POLL_MS = 20_000;
// 소리 파일은 몇 초면 만들어지므로 더 자주 물어본다
const AUDIO_COPY_POLL_MS = 5_000;
// 받던 연결이 끊겼거나 소리 파일이 안 열리면 다른 화질로 바꾸기 전에 같은 파일을 이만큼씩 기다렸다 다시 불러온다
const RELOAD_DELAYS_MS = [1_000, 2_000];
// 마지막 실패 뒤 이만큼 잘 재생됐으면 다시 처음부터 센다
const RELOAD_RESET_MS = 60_000;
// 통신이 끊겨 다음 영상의 화면으로 옮기지 못했으면 이만큼 뒤 다시 해 본다
const ONLINE_RETRY_MS = 5_000;
// 음성만 듣는 동안 미리 받아 둘 다음 곡 수: 통신이 몇 분 끊겨도 이어지게 (한 곡에 보통 3~4MB)
const PRELOAD_NEXT = 3;
// 영상 상태·사본 확인이 이만큼 답이 없으면 끊긴 것으로 본다 (서버가 NAS 연결을 확인하는 시간보다 길게)
const AVAILABILITY_TIMEOUT_MS = 12_000;
// 재생 위치 저장이 이만큼 답이 없으면 그만둔다. 조용히 끊긴 동안 쌓이면 브라우저의 서버당 연결(6개)을 다 차지해 다시 연결돼도 아무것도 못 받는다
const SAVE_TIMEOUT_MS = 8_000;
// 재생이 멈춘 채 이만큼 한 조각도 더 받지 못하면 연결이 조용히 끊긴 것으로 본다
const SILENT_STALL_MS = 10_000;
// 다시 불러와도 같은 곳에서 또 멈추면 기다리는 시간을 두 배씩 늘린다 (최대 8배). 첫 조각이 늦게 오는 회선에서 받던 것을 버리기만 되풀이하지 않도록
const MAX_STALL_DOUBLINGS = 3;
// 조용히 끊겼던 연결이 되살아날 때는 상태 확인의 답이 영상보다 먼저 온다. 다시 불러오기 전에 이만큼 더 본다
const REVIVE_WAIT_MS = 1_500;

/** 잠금 화면·알림창 재생 정보. 음성만 듣기로 화면을 꺼도 무엇을 듣는지 보이게 썸네일과 인물도 넣는다 */
function setSessionMetadata(title: string, artwork?: string | null, artist?: string) {
  try {
    if (!navigator.mediaSession || typeof MediaMetadata === "undefined") return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title, artist: artist || "미디어 아카이브",
      artwork: artwork ? [{ src: new URL(artwork, location.href).href }] : [],
    });
  } catch { /* 제목 표시만 못 할 뿐 */ }
}

/**
 * 밖에서 열었는지: 이 PC·같은 공유기(사설 주소)면 원본도 충분히 빠르다.
 * Tailscale(100.x·*.ts.net·PC 이름)·ngrok 등과 데이터 절약 모드는 720p로 본다
 */
function isRemoteHost(): boolean {
  const host = location.hostname;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host);
  return saveData || !local;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
// 모바일(좁은 화면·터치) 앞뒤로 넘기기 버튼 (초)
const SEEK_STEPS = [-600, -60, -10, 10, 60, 600];
// 넘기는 양 글자: "10초" / "1분"
const seekAmount = (delta: number) => Math.abs(delta) >= 60 ? `${Math.abs(delta) / 60}분` : `${Math.abs(delta)}초`;
// 화면 가운데 표시용. 빼기는 하이픈(-) 대신 잘 보이는 빼기 기호(−)
const seekLabel = (delta: number) => `${delta > 0 ? "+" : "−"}${seekAmount(delta)}`;
// 가장 자주 쓰는 간격. 이 버튼만 숫자가 든 둥근 화살표로 크게 보인다
const MAIN_SEEK_SECONDS = 10;
// 전체 화면 넘기기 버튼이 손대지 않으면 사라지기까지의 시간
const FS_CONTROLS_MS = 2000;
const PROGRESS_SAVE_INTERVAL_MS = 10_000;
const AUTO_NEXT_SECONDS = 5;
const PREFS_KEY = "player-prefs";

/** 재생 순서(영상이 끝난 뒤 동작)는 유튜브 플레이어와 같이 쓰므로 lib/play-order.ts에서 읽고 쓴다 */
interface PlayerPrefs {
  speed: number;
  volume: number;
  muted: boolean;
  captions: boolean;
  /** 극장 모드: 재생 화면을 넓게 */
  theater: boolean;
  quality: QualityPref;
  captionBg?: CaptionBg;
  /** 음성만 듣기: 영상 대신 썸네일을 보이고 소리 파일만 받는다 (다음 영상에도 이어짐) */
  audioOnly?: boolean;
}

const DEFAULT_PREFS: PlayerPrefs = { speed: 1, volume: 1, muted: true, captions: false, theater: false, quality: "auto" };

type PlayTarget = { id?: string; href: string; title: string };
/** 화면 밖(화면 속 화면 창·다른 창)에서 같은 <video>로 이어 트는 영상. low = 720p 사본, audio = 음성만 듣기 소리 파일, directUrl = 직링크 외부 영상 */
type InPlaceVideo = { id: string; href: string; title: string; low: boolean; audio?: boolean; directUrl?: string };

// 크롬·엣지 PC의 문서 화면 속 화면(lib/doc-pip.ts)은 영상만 띄우는 기본 PiP와 달리 가사를 함께 그릴 수 있다
/** 기본 화면 속 화면 또는 문서 화면 속 화면 창(영상이 그 창 문서로 옮겨 감)에 이 영상이 떠 있는지 */
type SafariVideo = HTMLVideoElement & {
  webkitPresentationMode?: string;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
};
const inPip = (video: HTMLVideoElement | null) => video !== null && (document.pictureInPictureElement === video || (video as SafariVideo).webkitPresentationMode === "picture-in-picture" || video.ownerDocument !== document);

/** 화면 속 화면으로 보거나 다른 창을 보는 중이면, 페이지를 바꾸지 않고(바꾸면 PiP 창이 닫힘) 같은 플레이어에서 다음 영상을 튼다 */
const isAway = (video: HTMLVideoElement | null) =>
  document.visibilityState === "hidden" || inPip(video);
/**
 * 유튜브·외부 페이지 영상은 <video>로 틀 수 없어 전용 재생 화면으로 페이지를 바꾼다. 휴대폰 화면이 꺼졌거나 다른 앱을 보는 중이면
 * 유튜브가 재생을 막아 거기서 멈추고, 기본 화면 속 화면 창도 닫히며, 음성만 듣기도 풀리므로 그때는 순서에서 건너뛴다
 */
const isLinkItem = (item: { externalKind?: string } | undefined) => item?.externalKind === "youtube" || item?.externalKind === "external-page";
const subscribeNothing = () => () => {};
// 손가락으로 쓰는 기기(휴대폰·태블릿)인지. 이런 기기는 기본 전체 화면 버튼 대신 플레이어 전용 버튼을 쓴다
const COARSE_QUERY = "(pointer: coarse)";
const subscribeCoarse = (onChange: () => void) => {
  const query = matchMedia(COARSE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const isCoarsePointer = () => matchMedia(COARSE_QUERY).matches;
const COMPACT_QUERY = "(max-width: 768px)";
const subscribeCompactPlayer = (onChange: () => void) => {
  const query = matchMedia(COMPACT_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const isCompactPlayer = () => matchMedia(COMPACT_QUERY).matches;
const PLAY_MODE_ICONS = { off: "square", sequential: "listVideo", repeat: "rotateCw", shuffle: "shuffle" } as const;
/** 휴대폰 버튼 줄의 재생 순서 버튼에 아이콘과 함께 보이는 짧은 글자 */
const PLAY_MODE_SHORT = { off: "멈춤", sequential: "순차", repeat: "반복", shuffle: "랜덤" } as const;

// 재생 속도·음량·자동 다음 재생 설정은 브라우저에 기억한다 (저장소를 쓸 수 없으면 기본값)
function loadPrefs(): PlayerPrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * 자동 화질이 끊김 때문에 내린 단계(720p·480p). 같은 주소로 다시 열면 처음부터 그 화질로 틀어
 * 영상마다 다시 두 번씩 끊긴 뒤에야 내려가는 일을 막는다. 회선이 나아졌을 수 있어 6시간 뒤에는 잊는다.
 * 주소(host)별로 기억한다: 집 안(192.168.x)과 밖(ts.net)은 회선이 다르다
 */
const AUTO_LOW_KEY = "player-auto-low";
const AUTO_LOW_TTL_MS = 6 * 60 * 60 * 1000;
type AutoLowTier = 720 | 480;

function loadAutoLow(): AutoLowTier | null {
  try {
    const saved = JSON.parse(localStorage.getItem(AUTO_LOW_KEY) ?? "null");
    if (!saved || saved.host !== location.host || !(Date.now() - saved.at < AUTO_LOW_TTL_MS)) return null;
    return saved.tier === 480 || saved.tier === 720 ? saved.tier : null;
  } catch {
    return null;
  }
}

function saveAutoLow(tier: AutoLowTier | null) {
  try {
    if (tier) localStorage.setItem(AUTO_LOW_KEY, JSON.stringify({ host: location.host, tier, at: Date.now() }));
    else localStorage.removeItem(AUTO_LOW_KEY);
  } catch {
    // 기억하지 못하면 예전처럼 끊길 때 다시 내린다
  }
}

function savePrefs(prefs: Partial<PlayerPrefs>) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...prefs }));
  } catch {
    // 개인 정보 보호 모드 등 — 설정만 기억하지 못할 뿐 재생에는 영향 없음
  }
}

// 고른 자막(언어 값, "" = 끔)만 보이게 한다. 가사 트랙은 가사 켬/끔을 따른다.
// hideAll: 화면 밖에서 다른 영상을 이어 트는 중이라 이 페이지 영상의 자막을 숨김
function applyCaptions(video: HTMLVideoElement | null, lang: string, lyricElement: HTMLTrackElement | null, lyricsOn: boolean, hideAll: boolean) {
  const tracks = video?.textTracks;
  if (!tracks) return;
  for (let i = 0; i < tracks.length; i++) {
    tracks[i].mode = tracks[i] === lyricElement?.track ? (lyricsOn ? "showing" : "hidden") : (!hideAll && lang && tracks[i].language === lang ? "showing" : "hidden");
  }
}

// 단축키 버튼의 툴팁과 눌러서 펼친 목록이 같이 쓴다
const SHORTCUTS: Shortcut[] = [
  ["Space / K", "재생 · 일시정지"],
  ["← / →", "5초 뒤로 · 앞으로"],
  ["J / L", "10초 뒤로 · 앞으로"],
  ["↑ / ↓", "음량 조절"],
  ["M", "음소거"],
  ["F", "전체 화면"],
  ["T", "극장 모드"],
  ["I", "화면 속 화면"],
  ["C", "자막 켜기 · 끄기"],
  ["< / >", "재생 속도"],
  ["0 ~ 9", "해당 위치로 이동 (10% 단위)"],
  ["Shift + N / P", "다음 · 이전 영상"],
  ["?", "단축키 목록 열기 · 닫기"],
];

// TypeScript 기본 타입에 아직 없는 Media Session 동작 (크롬 계열 자동 화면 속 화면)
const ENTER_PIP_ACTION = "enterpictureinpicture" as string as MediaSessionAction;

/** 지금 위치에서 끊김 없이 받아 둔 끝 (초) */
function bufferedEnd(video: HTMLVideoElement): number {
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= video.currentTime && video.currentTime <= video.buffered.end(i)) return video.buffered.end(i);
  }
  return 0;
}

export default function VideoPlayer({ mediaId, title = "", src, poster, subtitles = [], lyrics = null, lyricsOffsetMs = 0, canEditLyrics = false, resumeFrom = 0, trackProgress = false, next = null, queue, autoSubtitles, markers = [], canEditMarkers = false, chapters = [], hasSourceUrl = false, preview = null, bookmarkUserId, startAt, shareScene, lowQualityReady = false, low480Status = "unavailable", audioOnlyStatus = "unavailable", originalQuality = "", outfits = NO_OUTFITS, isLocalVideo = true, outfitArtist = "", outfitAiConfigured = false, outfitWebConfigured = false, outfitSourceConfigured = false, mini = false, onCloseMini, sleepTimer, pauseForShorts = false, onPlaybackChange, onMiniLinkTarget, hasQueuedNext, queuedNext, takeQueuedNext, registerPip, registerFullscreen, onMinimize, onRestoreMini, onHandoff, queueOnly = false, header }: VideoPlayerProps) {
  const router = useRouter();
  const frameRef = useRef<HTMLDivElement>(null);
  const miniTitleRef = useRef<HTMLButtonElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lyricTrackRef = useRef<HTMLTrackElement>(null);
  const lastSavedRef = useRef(0);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
  }, []);
  const [fullscreen, setFullscreen] = useState(false);
  // 브라우저가 플레이어 전체 화면을 허락하지 않았을 때 창 크기로 채운 상태
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  // 기본 재생 막대의 전체 화면 버튼(또는 영상 두 번 클릭)으로 <video>만 전체 화면인 상태. 넘기기·가사는 화면 맨 위 층(popover)에 띄운다
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const fsLayerRef = useRef<HTMLDivElement>(null);
  const fsUi = fullscreen || pseudoFullscreen || videoFullscreen;
  const [pipActive, setPipActive] = useState(false);
  // 문서 화면 속 화면 창과 그 창에 가사를 그릴 자리 (열려 있을 때만). detach = 창을 다음 플레이어에 넘기기 전에 이 플레이어와 떼기
  const [docPip, setDocPip] = useState<{ win: Window; layer: HTMLDivElement; detach: () => void } | null>(null);
  const docPipRef = useRef(docPip);
  useEffect(() => { docPipRef.current = docPip; }, [docPip]);
  const videoHostRef = useRef<HTMLDivElement>(null);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fsControls, setFsControls] = useState(false);
  const fsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 구간 재생 중이면 그 구간 (끝에서 멈춤)
  const segmentRef = useRef<Marker | null>(null);
  // 구간·챕터는 아래 목록과 장면 막대가 함께 쓴다 (추가·삭제하면 둘 다 바뀜)
  const [segments, setSegments] = useState(markers);
  const [chapterList, setChapterList] = useState(chapters);
  const showSegments = canEditMarkers || segments.length > 0;
  const showSceneBar = segments.length > 0 || chapterList.length > 0 || Boolean(preview) || (!mini && Boolean(bookmarkUserId));

  const [isMuted, setIsMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const audioPrefsReady = useRef(false);
  const [speed, setSpeed] = useState(1);
  const [playMode, setPlayMode] = useState<PlayMode>("sequential");
  // 끝난 뒤 넘어갈 영상 (순차면 다음 영상, 랜덤이면 끝날 때 고른 영상)
  const [upNext, setUpNext] = useState<PlayTarget | null>(null);
  // 화면 밖에서 이어 트는 영상 (없으면 이 페이지의 영상). 진행 저장·조회수·랜덤 기록은 지금 트는 영상 기준
  const [inPlace, setInPlace] = useState<InPlaceVideo | null>(null);
  const [liveQueue, setLiveQueue] = useState(queue);
  const [syncedPropQueue, setSyncedPropQueue] = useState(queue);
  if (queue !== syncedPropQueue) {
    setSyncedPropQueue(queue);
    setLiveQueue(queue);
  }
  const currentId = inPlace?.id ?? mediaId;
  const currentIdRef = useRef(mediaId);
  const transitionRef = useRef(0);
  /** 영상이 끝나 저절로 시작한 넘어가기의 번호 (취소하면 이것만 버린다) */
  const automaticTurnRef = useRef(0);
  /** 서버에 파일이 없다고 확인된 영상: 화면 밖·음성만 재생 순서에서 건너뛴다 */
  const [missingIds, setMissingIds] = useState<ReadonlySet<string>>(new Set());
  const markMissing = (id: string) => setMissingIds(ids => new Set(ids).add(id));
  /** 통째로 받아 둔 소리 파일들과, 그중 지금 <video>에 물린 것 */
  const [audioPreloader] = useState(() => createAudioPreloader(id => markMissing(id)));
  const [preloaded, setPreloaded] = useState<{ id: string; url: string } | null>(null);
  /** 랜덤 재생에서 미리 골라 둔 다음 영상들: 소리 파일을 받아 둔 그 순서로 넘어가야 한다 */
  const shufflePlanRef = useRef<QueueWindowItem[]>([]);
  const viewingRef = useRef<{ id: string; startedAt: number } | null>(null);
  useEffect(() => { currentIdRef.current = currentId; }, [currentId]);
  // 다음 영상을 서버에 물어보는 사이 재생 화면과 작은 창을 오갈 수 있어, 물어본 뒤에는 지금 값을 읽는다
  const miniRef = useRef(mini);
  useEffect(() => { miniRef.current = mini; }, [mini]);
  const listQuery = liveQueue?.listQuery;
  useEffect(() => { onPlaybackChange?.(currentId, playing, listQuery); }, [currentId, playing, listQuery, onPlaybackChange]);
  const shuffleItems = useMemo(() => (liveQueue?.items ?? []).filter(item => item.id !== currentId), [liveQueue, currentId]);
  // 자막 선택: "off" = 끔, "default" = 켬(자동 번역 자막이 있으면 그것, 없으면 첫 자막), 그 밖에는 고른 자막의 언어 값
  const [captionChoice, setCaptionChoice] = useState("off");
  const [captionBg, setCaptionBg] = useState<CaptionBg>("solid");
  const [importedSubtitles, setImportedSubtitles] = useState<SubtitleTrack[]>([]);
  const [subtitleImportNotice, setSubtitleImportNotice] = useState("");
  const [importingSubtitle, setImportingSubtitle] = useState(false);
  const subtitleFileRef = useRef<HTMLInputElement>(null);
  const allSubtitles = [...subtitles, ...importedSubtitles.filter(track => !subtitles.some(existing => existing.lang === track.lang))];
  const auto = useAutoSubtitles(videoRef, mediaId, autoSubtitles?.status ?? "none");
  const [subtitleSourceLanguage, setSubtitleSourceLanguage] = useState<SubtitleSourceLanguage>("auto");
  const showAutoSubtitleControls = Boolean(autoSubtitles?.available && autoSubtitles.canStart && (auto.status !== "done" || auto.untranslated > 0 || auto.language === "ko"));
  const autoShown = auto.cueCount > 0 || auto.active;
  const captionOptions = [...allSubtitles.map(track => ({ lang: track.lang, label: track.label })), ...(autoShown ? [{ lang: AUTO_TRACK_LANG, label: AUTO_TRACK_LABEL }] : [])];
  const preferredCaption = auto.cueCount > 0 ? AUTO_TRACK_LANG : allSubtitles[0]?.lang ?? "";
  const captionLang = captionChoice === "off" ? "" : captionChoice === "default" ? preferredCaption : captionChoice;
  const canImportSubtitle = !inPlace && Boolean(autoSubtitles?.canStart);
  const canExportSubtitle = !inPlace && auto.cueCount > 0;
  const [theater, setTheater] = useState(false);
  // 화면 속 화면은 지원하는 브라우저에서만 버튼을 보인다 (서버 렌더링 때는 없음)
  const pipSupported = useSyncExternalStore(subscribeNothing, () => document.pictureInPictureEnabled === true || documentPip() !== undefined || "webkitSetPresentationMode" in HTMLVideoElement.prototype, () => false);
  const touchDevice = useSyncExternalStore(subscribeCoarse, isCoarsePointer, () => false);
  const compactViewport = useSyncExternalStore(subscribeCompactPlayer, isCompactPlayer, () => false);
  const compactPlayer = compactViewport && !mini;
  const [compactSettingsOpen, setCompactSettingsOpen] = useState(false);
  const compactSettingsId = `local-player-settings-${mediaId}`;
  // 휴대폰 일반 화면에서 영상을 누르면 잠깐 보이는 전용 전체 화면 버튼
  const [touchUi, setTouchUi] = useState(false);
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── 화질 (원본 / 720p 사본) ────────────────────────────────────
  // 저장된 화질 설정을 읽기 전(서버 렌더링 포함)에는 영상을 불러오지 않아 원본을 헛되이 받지 않는다
  const [quality, setQuality] = useState<QualityPref | null>(null);
  const [lowStatus, setLowStatus] = useState<LowQualityStatus>(!isLocalVideo ? "unavailable" : lowQualityReady ? "ready" : "pending");
  const effectiveLowStatus: LowQualityStatus = isLocalVideo ? lowStatus : "unavailable";
  // 원본이 자꾸 끊기거나 이 기기에서 열리지 않음 → 자동이면 720p
  const [struggling, setStruggling] = useState(false);
  const [qualityNotice, setQualityNotice] = useState("");
  const remote = useSyncExternalStore(subscribeNothing, isRemoteHost, () => false);
  const autoLow = remote || struggling;
  // 480p 사본은 필요할 때만 만든다: 직접 고르거나, 자동인데 720p(또는 720p를 만들 수 없는 원본)도 자꾸 끊길 때
  const [low480, setLow480] = useState<CopyStatus>(isLocalVideo ? low480Status : "unavailable");
  const [struggling480, setStruggling480] = useState(false);
  const wants480 = isLocalVideo && (quality === "480p" || (quality === "auto" && struggling480));
  // 지금 틀 사본 높이 (null = 원본). 480p가 아직 없으면 720p로, 그것도 없으면 원본으로 본다
  const lowTier: 480 | 720 | null = wants480 && low480 === "ready" ? 480
    : effectiveLowStatus === "ready" && (quality === "720p" || quality === "480p" || (quality === "auto" && autoLow)) ? 720 : null;
  const useLow = lowTier !== null;
  const waitingFor480 = wants480 && low480 !== "ready" && low480 !== "unavailable";
  const waitingFor720 = lowTier === null && struggling && effectiveLowStatus === "pending";
  // 음성만 듣기: 켜면 소리 파일을 만들고(이미 있으면 바로), 다 될 때까지는 지금 화질 그대로 들려 준다
  const [audioOnly, setAudioOnly] = useState(false);
  const audioOnlyRef = useRef(audioOnly);
  useEffect(() => { audioOnlyRef.current = audioOnly; }, [audioOnly]);
  const [audioCopy, setAudioCopy] = useState<CopyStatus>(isLocalVideo ? audioOnlyStatus : "unavailable");
  const wantsAudio = isLocalVideo && audioOnly && audioCopy !== "unavailable";
  const useAudio = wantsAudio && audioCopy === "ready";
  const waitingForAudio = wantsAudio && !useAudio;
  /** 지금 소리 파일을 틀고 있는지 (화면 밖에서 이어 트는 영상 포함) */
  const playingAudioCopy = inPlace ? Boolean(inPlace.audio) : useAudio;
  const videoSrc = inPlace
    ? (inPlace.directUrl ?? `/api/stream?id=${encodeURIComponent(inPlace.id)}&type=video${inPlace.audio ? "&q=audio" : inPlace.low ? "&q=720" : ""}`)
    : quality === null ? undefined : useAudio ? `${src}&q=audio` : useLow ? `${src}&q=${lowTier}` : src;
  const preloadedSrc = playingAudioCopy && preloaded?.id === currentId ? preloaded.url : undefined;
  const recoveryKey = `${currentId}\n${videoSrc ?? ""}`;
  const [recovery, setRecovery] = useState<{ key: string; state: PlaybackRecoveryState } | null>(null);
  const recoveryRequest = useRef<AbortController | null>(null);
  const reloadRef = useRef<{ key: string; count: number; at: number } | null>(null);
  const activeRecovery = recovery?.key === recoveryKey ? recovery.state : null;
  if (recovery && recovery.key !== recoveryKey) setRecovery(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stallReloadRef = useRef<{ key: string; time: number; count: number } | null>(null);
  useLayoutEffect(() => () => {
    clearTimeout(stallTimerRef.current);
    recoveryRequest.current?.abort();
    recoveryRequest.current = null;
  }, [recoveryKey]);
  const currentPoster = inPlace ? liveQueue?.items.find(item => item.id === currentId)?.poster : poster;
  useMiniPlayerAccent(playerRef, videoRef, mini, currentId, videoSrc, currentPoster);
  const ambientLevel = useAmbientLevel();
  const [artworkSource, setArtworkSource] = useState<string>();
  const showArtwork = Boolean(videoSrc && artworkSource === videoSrc && currentPoster);
  const cinema = theater && !mini && !pipActive && !fsUi && !nativeFullscreen;
  const cinemaTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const revealCinemaControls = useCallback(() => {
    const player = playerRef.current;
    player?.removeAttribute("data-cinema-idle");
    clearTimeout(cinemaTimer.current);
    if (cinema && playing && player) cinemaTimer.current = setTimeout(() => player.setAttribute("data-cinema-idle", ""), 3200);
  }, [cinema, playing]);
  useEffect(() => {
    revealCinemaControls();
    return () => clearTimeout(cinemaTimer.current);
  }, [revealCinemaControls]);
  // 화질을 바꿔 다시 불러올 때 보던 위치·재생 상태를 이어 가기 위해 기억한다
  const positionRef = useRef({ time: 0, playing: false, loaded: false });
  const stallsRef = useRef<number[]>([]);
  const lastSeekRef = useRef(0);
  const [osd, setOsd] = useState("");
  const [resumeNotice, setResumeNotice] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showLyrics, setShowLyrics] = useState(true);
  const [offsetMs, setOffsetMs] = useState(lyricsOffsetMs);
  const [savedOffsetMs, setSavedOffsetMs] = useState(lyricsOffsetMs);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>();
  const [lyricsDraft, setLyricsDraft] = useState<string | null>(null);
  const [savedLyrics, setSavedLyrics] = useState(() => parseLyrics(lyrics ?? "").text);
  // 작은 창에서 넘어간 영상의 재생 화면으로 돌아오면 끊기지 않게 같은 플레이어를 이어 쓰므로, 그때 받은 가사·구간·챕터·720p 상태로 한 번 맞춘다
  // 음성만 듣다가 넘어간 영상의 재생 화면이 이 플레이어를 이어받으면(onHandoff) mediaId가 바뀌므로, 그때도 새 영상 값으로 맞춘다
  const [waitingFullProps, setWaitingFullProps] = useState(queueOnly);
  const [syncedMediaId, setSyncedMediaId] = useState(mediaId);
  if ((waitingFullProps && !queueOnly) || mediaId !== syncedMediaId) {
    setWaitingFullProps(false);
    if (mediaId !== syncedMediaId) {
      setSyncedMediaId(mediaId);
      setLyricsDraft(null);
      setImportedSubtitles([]);
      setSubtitleImportNotice("");
      setQualityNotice("");
      setResumeNotice(false);
      setUpNext(null);
      setCountdown(null);
    }
    setSegments(markers);
    setChapterList(chapters);
    setSavedLyrics(parseLyrics(lyrics ?? "").text);
    setOffsetMs(lyricsOffsetMs);
    setSavedOffsetMs(lyricsOffsetMs);
    setLowStatus(!isLocalVideo ? "unavailable" : lowQualityReady ? "ready" : "pending");
    setLow480(isLocalVideo ? low480Status : "unavailable");
    setAudioCopy(isLocalVideo ? audioOnlyStatus : "unavailable");
    // 새 화면의 영상을 이미 듣는 중이면 이 화면의 재생으로 바꾼다. 소리 파일이면 주소가 그대로라 다시 불러오지 않는다
    if (mediaId !== syncedMediaId && inPlace?.id === mediaId) {
      setInPlace(null);
      if (inPlace.audio) setAudioCopy("ready");
    }
  }
  const parsedLyrics = useMemo(() => {
    try {
      return parseLyrics(lyricsDraft ?? savedLyrics);
    } catch {
      return parseLyrics("");
    }
  }, [lyricsDraft, savedLyrics]);
  const lyricIndex = activeLyricIndex(parsedLyrics.cues, currentTime, offsetMs);
  const reactions = useMediaReactions(mediaId, !mini && !inPlace, currentTime, playing);
  const [outfitList, setOutfitList] = useState(outfits);
  const [syncedOutfitsProp, setSyncedOutfitsProp] = useState(outfits);
  if (outfits !== syncedOutfitsProp) {
    setSyncedOutfitsProp(outfits);
    setOutfitList(outfits);
  }
  const [dismissedOutfitToast, setDismissedOutfitToast] = useState<string | null>(null);
  const activeOutfitToast = useMemo(() => {
    if (mini || inPlace || !playing || !outfitList.length) return null;
    const found = outfitList.find(o => currentTime >= o.timeSec && currentTime <= o.timeSec + 3.5);
    if (!found || found.id === dismissedOutfitToast) return null;
    return found;
  }, [currentTime, dismissedOutfitToast, inPlace, mini, outfitList, playing]);

  const jumpToOutfitPanel = () => {
    const panel = document.getElementById("outfit-panel") as HTMLDetailsElement | null;
    if (panel) {
      panel.open = true;
      const scrollToPanel = () => {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      if (compactPlayer) {
        openPlaybackPanel("scenes");
        requestAnimationFrame(scrollToPanel);
      } else {
        scrollToPanel();
      }
    }
  };

  const showOsd = useCallback((text: string) => {
    setOsd(text);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => setOsd(""), 800);
  }, []);

  // ── 재생 위치 저장 ─────────────────────────────────────────────
  const saveProgress = useCallback((useBeacon = false) => {
    const video = videoRef.current;
    // 화면 밖에서 다른 영상으로 이어 트는 중이면 그 영상의 위치로 저장한다
    const id = currentIdRef.current;
    const viewing = viewingRef.current;
    if (!trackProgress || viewing?.id !== id || !video || !video.duration || !Number.isFinite(video.duration)) return;
    const body = JSON.stringify({ position: video.currentTime, duration: video.duration, startedAt: viewing.startedAt });
    lastSavedRef.current = Date.now();
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon(`/api/progress/${id}`, new Blob([body], { type: "text/plain" }));
      return;
    }
    return fetch(`/api/progress/${id}`, { method: "POST", body, keepalive: true, signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) }).catch(() => {});
  }, [trackProgress]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") saveProgress(true); };
    const onPageHide = () => saveProgress(true);
    const onSwitch = () => { saveProgress(true); videoRef.current?.pause(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("persistent-player-switch", onSwitch);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("persistent-player-switch", onSwitch);
      saveProgress(true); // 다른 영상으로 이동할 때(클라이언트 전환)도 저장
    };
  }, [saveProgress]);

  // ── 저장된 설정 적용 ───────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const prefs = loadPrefs();
    video.playbackRate = prefs.speed;
    video.volume = prefs.volume;
    video.muted = prefs.muted;
    setIsMuted(prefs.muted);
    audioPrefsReady.current = true;
    setSpeed(prefs.speed);
    setPlayMode(loadPlayMode());
    setTheater(prefs.theater);
    setQuality(QUALITY_PREFS.includes(prefs.quality) ? prefs.quality : "auto");
    setAudioOnly(prefs.audioOnly === true);
    // 이 주소에서 최근 자동 화질이 끊김으로 내려갔으면 그 단계부터 시작한다 (자동일 때만 쓰임)
    const autoLowTier = loadAutoLow();
    setStruggling(current => current || autoLowTier !== null);
    setStruggling480(current => current || autoLowTier === 480);
    setCaptionChoice(prefs.captions ? "default" : "off");
    setCaptionBg(isCaptionBg(prefs.captionBg) ? prefs.captionBg : "solid");
    if (!prefs.muted) {
      void playVideo(video, () => showOsd("소리 켜짐 · 재생 버튼을 눌러 시작하세요"));
    }
  }, [showOsd]);

  useEffect(() => {
    const element = lyricTrackRef.current;
    if (!element || parsedLyrics.cues.length === 0) return;
    // 메타데이터가 클라이언트 초기화 전에 로드된 경우에도 실제 영상 길이를 사용한다.
    const loadedDuration = videoRef.current?.duration;
    const knownDuration = duration ?? (loadedDuration !== undefined && Number.isFinite(loadedDuration) ? loadedDuration : undefined);
    const url = URL.createObjectURL(new Blob([lyricsToVtt(parsedLyrics.cues, offsetMs, knownDuration)], { type: "text/vtt" }));
    // hidden 상태에서도 파일을 읽고, 아래 효과에서 현재 표시 설정을 적용한다.
    element.track.mode = "hidden";
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [parsedLyrics, offsetMs, duration, inPlace]);

  // 자동 번역 자막 트랙은 첫 줄이 도착할 때 생기므로 줄 수가 바뀌어도 다시 적용한다
  useEffect(() => {
    // HTML lyrics stay clear of controls. Video-only PiP/iOS fullscreen still need native captions (document PiP draws HTML lyrics).
    applyCaptions(videoRef.current, captionLang, lyricTrackRef.current, showLyrics && ((pipActive && !docPip) || nativeFullscreen), Boolean(inPlace));
  }, [captionLang, showLyrics, parsedLyrics, offsetMs, duration, inPlace, auto.cueCount, pipActive, docPip, nativeFullscreen, importedSubtitles.length]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // 문서 화면 속 화면은 이 이벤트가 없으므로 창을 열고 닫을 때 직접 보낸다 (openDocPip)
    const changed = () => setPipActive(inPip(video));
    const enterFullscreen = () => setNativeFullscreen(true);
    const leaveFullscreen = () => setNativeFullscreen(false);
    video.addEventListener("webkitpresentationmodechanged", changed);
    video.addEventListener("enterpictureinpicture", changed);
    video.addEventListener("leavepictureinpicture", changed);
    video.addEventListener("webkitbeginfullscreen", enterFullscreen);
    video.addEventListener("webkitendfullscreen", leaveFullscreen);
    return () => {
      video.removeEventListener("webkitpresentationmodechanged", changed);
      video.removeEventListener("enterpictureinpicture", changed);
      video.removeEventListener("leavepictureinpicture", changed);
      video.removeEventListener("webkitbeginfullscreen", enterFullscreen);
      video.removeEventListener("webkitendfullscreen", leaveFullscreen);
    };
  }, []);

  // ── 조작 ──────────────────────────────────────────────────────
  /** 통신이나 소리 파일을 기다리던 자동 넘어가기를 버린다 (직접 누른 다음·이전은 그대로) */
  const cancelAutomaticTurn = useCallback(() => {
    if (automaticTurnRef.current !== transitionRef.current) return;
    transitionRef.current++;
    stopSilence();
  }, []);
  /** 이 앱에서 멈추기 (밖에서 멈춘 것과 달리 "재생 중" 표시를 바로 푼다) */
  const pauseHere = useCallback(() => {
    sessionStopped();
    videoRef.current?.pause();
    cancelAutomaticTurn();
  }, [cancelAutomaticTurn]);
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else pauseHere();
  }, [pauseHere]);

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.duration || Infinity, video.currentTime + delta));
    showOsd(seekLabel(delta));
  }, [showOsd]);

  const changeSpeed = useCallback((value: number) => {
    const video = videoRef.current;
    if (video) video.playbackRate = value;
    setSpeed(value);
    savePrefs({ speed: value });
    showOsd(`${value}x`);
  }, [showOsd]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 0.5;
    showOsd(video.muted ? "음소거" : `음량 ${Math.round(video.volume * 100)}%`);
  }, [showOsd]);

  const toggleCaptions = useCallback(() => {
    if (!captionOptions.length) return;
    const on = captionChoice !== "off";
    setCaptionChoice(on ? "off" : "default");
    savePrefs({ captions: !on });
    showOsd(on ? "자막 끔" : "자막 켬");
  }, [captionOptions.length, captionChoice, showOsd]);

  const changeCaption = (lang: string) => {
    setCaptionChoice(lang || "off");
    savePrefs({ captions: Boolean(lang) });
  };

  const changeCaptionBg = (value: CaptionBg) => {
    setCaptionBg(value);
    savePrefs({ captionBg: value });
  };

  // 번역 자막 만들기: 지금 보는 위치부터 만들고, 만들어지는 대로 보이게 자동 번역 자막을 고른다
  const startAutoSubtitles = async () => {
    if (await auto.start(videoRef.current?.currentTime ?? 0, subtitleSourceLanguage)) changeCaption(AUTO_TRACK_LANG);
  };

  const importSubtitle = async (file: File) => {
    setSubtitleImportNotice("");
    setImportingSubtitle(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`/api/media/${encodeURIComponent(mediaId)}/subtitles/import`, { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "자막을 불러오지 못했습니다.");
      setImportedSubtitles(previous => [...previous, { lang: result.lang, label: result.label, src: result.src }]);
      changeCaption(result.lang);
      setSubtitleImportNotice(`${result.label}을 불러와 표시합니다. (${result.count}줄)`);
    } catch (error) {
      setSubtitleImportNotice(error instanceof Error ? error.message : "자막을 불러오지 못했습니다.");
    } finally { setImportingSubtitle(false); }
  };

  // 플레이어 틀(넘기기 버튼 포함)을 전체 화면으로. 휴대폰에서는 브라우저 기본 전체 화면처럼 가로 영상이면 가로로 돌린다 (전체 화면을 나가면 풀림)
  const enterFrameFullscreen = useCallback(async () => {
    const frame = frameRef.current;
    if (!frame?.requestFullscreen) return;
    await frame.requestFullscreen();
    const video = videoRef.current;
    const orientation = screen.orientation as ScreenOrientation & { lock?: (type: string) => Promise<void> };
    if (video && video.videoWidth > video.videoHeight && matchMedia("(pointer: coarse)").matches) orientation?.lock?.("landscape").catch(() => {});
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (pseudoFullscreen) setPseudoFullscreen(false);
    else enterFrameFullscreen().catch(() => {});
  }, [enterFrameFullscreen, pseudoFullscreen]);

  // 전체 화면의 앞뒤로 넘기기 버튼: 화면을 만지거나 마우스를 움직이면 보이고 2초 뒤 숨는다 (영상을 가리는 시간을 줄임)
  const revealFsControls = useCallback(() => {
    setFsControls(true);
    if (fsTimerRef.current) clearTimeout(fsTimerRef.current);
    fsTimerRef.current = setTimeout(() => setFsControls(false), FS_CONTROLS_MS);
  }, []);
  const hideFsControls = useCallback(() => {
    if (fsTimerRef.current) clearTimeout(fsTimerRef.current);
    setFsControls(false);
  }, []);

  // 버튼 밖을 누르면 보이기·숨기기를 번갈아 하고, 버튼을 누르면 숨는 시간을 다시 센다.
  // 창 크기 전체 화면일 때 화면을 누르면(사용자 동작이 있을 때만 브라우저가 허락) 진짜 전체 화면으로 올린다
  const handleFsPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const onControls = event.target instanceof Element && event.target.closest(".player-fs-seek, .player-fs-exit");
    if (onControls || !fsControls) revealFsControls();
    else hideFsControls();
    if (!onControls && pseudoFullscreen && !document.fullscreenElement) {
      enterFrameFullscreen().catch(() => { /* 전환이 거부되면 창 크기 전체 화면을 유지한다. */ });
    }
  }, [fsControls, revealFsControls, hideFsControls, pseudoFullscreen, enterFrameFullscreen]);
  // 마우스는 움직일 때 보인다 (손가락은 누를 때만 — 누르며 살짝 움직여도 다시 켜지지 않게)
  const handleFsPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") revealFsControls();
  }, [revealFsControls]);

  // 휴대폰: 기본 전체 화면 버튼은 영상만 키우고, 그 뒤에 플레이어 전체 화면으로 바꾸는 것을 휴대폰 브라우저가 막는다.
  // 그래서 기본 버튼을 숨기고 이 버튼으로 바로 플레이어(넘기기·가사 포함)를 전체 화면으로 띄운다.
  // 틀 전체 화면이 없는 iPhone은 영상 기본 전체 화면(가사는 기본 자막으로 보임)
  const revealTouchUi = useCallback(() => {
    setTouchUi(true);
    if (touchTimerRef.current) clearTimeout(touchTimerRef.current);
    touchTimerRef.current = setTimeout(() => setTouchUi(false), FS_CONTROLS_MS + 500);
  }, []);
  useEffect(() => () => { if (touchTimerRef.current) clearTimeout(touchTimerRef.current); }, []);
  const enterFullscreenByTouch = useCallback(() => {
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    const fillWindow = () => { setPseudoFullscreen(true); revealFsControls(); };
    try {
      if (frameRef.current?.requestFullscreen) enterFrameFullscreen().catch(fillWindow);
      else if (video?.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else fillWindow();
    } catch { fillWindow(); }
  }, [enterFrameFullscreen, revealFsControls]);

  useEffect(() => {
    if (!registerFullscreen || mini) return;
    registerFullscreen(enterFullscreenByTouch);
    return () => registerFullscreen(null);
  }, [registerFullscreen, mini, enterFullscreenByTouch]);

  useEffect(() => {
    const onChange = () => {
      // 기본 재생 막대의 전체 화면 버튼은 <video>만 키운다. 그 버튼이 사용자 동작을 써 버려 플레이어 틀로 바꿔 띄우는 것은
      // 브라우저가 막으므로, <video> 전체 화면은 그대로 두고 넘기기 버튼·가사를 그 위 맨 위 층(popover)에 띄운다
      const element = document.fullscreenElement;
      const layer = fsLayerRef.current;
      const videoOnly = Boolean(element) && element === videoRef.current;
      setVideoFullscreen(videoOnly);
      if (videoOnly) layer?.showPopover?.();
      else if (layer?.matches(":popover-open")) layer.hidePopover();
      const on = element === frameRef.current;
      setFullscreen(on);
      if (on || videoOnly) {
        setPseudoFullscreen(false);
        revealFsControls();
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (fsTimerRef.current) clearTimeout(fsTimerRef.current);
    };
  }, [revealFsControls]);

  // 창 크기 전체 화면: 뒤 페이지 스크롤을 막고, Esc로 끝낸다
  useEffect(() => {
    if (!pseudoFullscreen) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPseudoFullscreen(false); };
    document.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [pseudoFullscreen]);

  const toggleTheater = useCallback(() => {
    setTheater(on => {
      savePrefs({ theater: !on });
      return !on;
    });
  }, []);

  // 문서 화면 속 화면: 같은 <video>를 작은 창 문서로 옮기고(재생은 그대로 이어짐) 그 위에 가사를 그린다.
  // 창을 닫으면 원래 자리로 돌려놓는다. 기본 PiP 이벤트가 없으므로 같은 이름의 이벤트를 보내 기존 처리(상태·페이지 복귀)를 그대로 쓴다
  // 새로 연 창이든 이전 플레이어(유튜브 포함)가 맡겨 둔 창이든 같은 방법으로 <video>를 옮겨 넣는다
  const attachDocPip = useCallback((win: Window) => {
    const video = videoRef.current;
    if (!video) { win.close(); return; }
    const layer = win.document.createElement("div");
    layer.className = "pip-lyrics-layer";
    // 문서를 옮기면 브라우저가 재생을 멈추는 경우가 있어, 보던 중이었으면 다시 튼다
    const resume = (playing: boolean) => { if (playing) video.play().catch(() => {}); };
    const wasPlaying = !video.paused;
    win.document.body.replaceChildren(video, layer);
    resume(wasPlaying);
    const onClosed = () => {
      const host = videoHostRef.current;
      const playing = !video.paused;
      if (host && video.ownerDocument !== document) host.append(video);
      resume(playing);
      setDocPip(null);
      video.dispatchEvent(new Event("leavepictureinpicture"));
    };
    win.addEventListener("pagehide", onClosed, { once: true });
    const detach = () => {
      win.removeEventListener("pagehide", onClosed);
      video.pause();
    };
    setDocPip({ win, layer, detach });
    video.dispatchEvent(new Event("enterpictureinpicture"));
  }, []);
  const openDocPip = useCallback(async () => {
    const video = videoRef.current;
    if (!video) throw new Error("no video");
    const ratio = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoHeight / video.videoWidth : 9 / 16;
    const width = ratio > 1 ? 300 : 480;
    attachDocPip(await openDocPipWindow({ width, height: Math.round(width * ratio) }));
  }, [attachDocPip]);
  const openDocPipRef = useRef(openDocPip);
  useEffect(() => { openDocPipRef.current = openDocPip; }, [openDocPip]);
  const pipHandoffAutoPlayRef = useRef(false);
  // 이전 플레이어가 화면 속 화면 창을 맡겨 두었으면(유튜브 → 내 파일 영상 등) 받아서 그 창에서 이어 튼다
  useEffect(() => {
    const win = takeParkedPipWindow();
    if (win) {
      pipHandoffAutoPlayRef.current = true;
      attachDocPip(win);
    }
  }, [attachDocPip]);
  // 플레이어가 사라지면(다음 영상 페이지 등) 창은 다음 플레이어가 받아 가게 맡겨 둔다. 작은 창의 닫기 버튼으로 끝낼 때는 바로 닫는다
  const closingRef = useRef(false);
  useEffect(() => () => {
    const entry = docPipRef.current;
    if (!entry) return;
    entry.detach();
    if (closingRef.current) entry.win.close();
    else parkPipWindow(entry.win);
  }, []);
  useEffect(() => { docPip?.win.document.body.setAttribute("data-caption-bg", captionBg); }, [docPip, captionBg]);

  const togglePip = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (docPipRef.current) { docPipRef.current.win.close(); return; }
    if (document.pictureInPictureElement) { document.exitPictureInPicture().catch(() => {}); return; }
    const fallback = () => {
      const safari = video as SafariVideo;
      const failed = () => {
        showOsd(onMinimize ? "보관함 안의 작은 창으로 재생합니다" : "화면 속 화면을 열 수 없습니다");
        onMinimize?.();
      };
      try {
        if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
          void video.requestPictureInPicture().catch(failed);
        } else if (safari.webkitSetPresentationMode && safari.webkitSupportsPresentationMode?.("picture-in-picture") !== false) {
          safari.webkitSetPresentationMode(inPip(video) ? "inline" : "picture-in-picture");
        } else failed();
      } catch { failed(); }
    };
    if (documentPip()) openDocPip().catch(fallback);
    else fallback();
  }, [showOsd, openDocPip, onMinimize]);

  useEffect(() => {
    if (!registerPip || !pipSupported || mini) return;
    registerPip(togglePip, pipActive);
    return () => registerPip(null);
  }, [registerPip, pipSupported, mini, togglePip, pipActive]);

  // ── 화면을 벗어나면 자동으로 화면 속 화면 ──────────────────────
  // 브라우저는 클릭 없이 부른 requestPictureInPicture()를 막으므로 visibilitychange에서는 열 수 없다.
  // 대신 브라우저가 자동 전환을 허락하는 순간(탭 전환 등)에 부르는 Media Session 동작을 등록하고,
  // Safari(iPhone·iPad)용 autopictureinpicture 속성을 붙인다. 지원하지 않는 브라우저에서는 아무 일도 없다.
  useEffect(() => {
    const video = videoRef.current;
    const session = typeof navigator === "undefined" ? undefined : navigator.mediaSession;
    if (!video) return;
    video.setAttribute("autopictureinpicture", "");
    if (!session) return;
    try {
      session.setActionHandler(ENTER_PIP_ACTION, () => {
        // 가사가 보이는 문서 화면 속 화면을 먼저, 안 되면 기본 화면 속 화면
        if (inPip(video)) return;
        if (documentPip()) openDocPipRef.current().catch(() => video.requestPictureInPicture().catch(() => {}));
        else video.requestPictureInPicture().catch(() => {});
      });
    } catch {
      return; // 이 동작을 모르는 브라우저
    }
    return () => {
      try { session.setActionHandler(ENTER_PIP_ACTION, null); } catch {}
    };
  }, []);

  // 랜덤 재생 기록: 이 목록에서 지금 트는 영상을 본 것으로 남긴다
  const hasQueue = Boolean(queue?.items.length);
  useEffect(() => {
    if (listQuery === undefined || !hasQueue) return;
    markPlayed(listQuery, currentId);
  }, [listQuery, hasQueue, currentId]);

  /** 화면 밖·음성만 재생 순서에서 건너뛸 영상 */
  const isSkipped = useCallback((item: QueueWindowItem) => isLinkItem(item) || missingIds.has(item.id), [missingIds]);

  /** 목록에서 이번 탭에서 아직 안 본 영상들을 무작위로 count개까지 골라 둔다. 본 기록은 실제로 넘어갈 때만 새로 시작한다 (pickShuffle) */
  const planShuffle = useCallback((skipLinks: boolean, count: number) => {
    if (listQuery === undefined) return [];
    const items = (liveQueue?.items ?? []).filter(item => !skipLinks || !isSkipped(item));
    const plan = shufflePlanRef.current.filter(picked => picked.id !== currentId && items.some(item => item.id === picked.id));
    const plannedIds = new Set(plan.map(item => item.id));
    while (plan.length < count) {
      const item = pickShuffleItem(
        items.filter(entry => !plannedIds.has(entry.id)),
        currentId,
        listQuery,
        { persist: false, extraPlayed: plannedIds },
      );
      if (!item) break;
      plan.push(item);
      plannedIds.add(item.id);
    }
    shufflePlanRef.current = plan;
    return plan;
  }, [listQuery, liveQueue, currentId, isSkipped]);
  const pickShuffle = useCallback((skipLinks = false): PlayTarget | null => {
    const item = planShuffle(skipLinks, 1).at(0);
    if (!item || listQuery === undefined) return null;
    startShuffleRound(listQuery, currentId, item.id);
    return { id: item.id, href: `/play/${item.id}${listQuery}`, title: item.title };
  }, [planShuffle, listQuery, currentId]);

  /** 목록 순서에서 지금 트는 영상의 다음 (화면 밖에서 이어 틀 때는 페이지의 next가 아니라 이것) */
  const sequentialTarget = useCallback((wrap = false, skipLinks = false): PlayTarget | null => {
    const items = liveQueue?.items ?? [];
    const index = items.findIndex(item => item.id === currentId);
    const playable = (item: QueueWindowItem) => !skipLinks || !isSkipped(item);
    const nextItem = index >= 0 ? items.slice(index + 1).find(playable) : undefined;
    if (nextItem && listQuery !== undefined) return { id: nextItem.id, href: `/play/${nextItem.id}${listQuery}`, title: nextItem.title };
    if (index >= 0 && liveQueue?.hasNextBeyond && listQuery !== undefined) {
      return { id: "__beyond_next__", href: `/play/${currentId}${listQuery}`, title: "다음 영상" };
    }
    if (wrap && index >= 0 && listQuery !== undefined) {
      if (liveQueue?.hasPrevBeyond) {
        return { id: "__beyond_start__", href: `/play/${currentId}${listQuery}`, title: "처음 영상" };
      }
      const first = items.find(playable);
      if (first && first.id !== currentId) return { id: first.id, href: `/play/${first.id}${listQuery}`, title: first.title };
    }
    return inPlace ? null : next;
  }, [liveQueue, currentId, listQuery, inPlace, next, isSkipped]);

  /** 미리 받아 둘 다음 곡들을 트는 차례대로. 순차 재생은 목록 끝이면 처음부터 (81개 구간 밖은 넘어갈 때 알 수 있어 뺀다) */
  const upcomingIds = useCallback(() => {
    if (playMode === "shuffle") return planShuffle(true, PRELOAD_NEXT).map(item => item.id);
    const items = liveQueue?.items ?? [];
    const index = items.findIndex(item => item.id === currentId);
    const wrapped = liveQueue?.hasPrevBeyond || liveQueue?.hasNextBeyond ? [] : items.slice(0, Math.max(0, index));
    const following = [...items.slice(index + 1), ...wrapped].filter(item => !isSkipped(item)).map(item => item.id);
    return index < 0 ? [sequentialTarget(true, true)?.id ?? ""] : following.slice(0, PRELOAD_NEXT);
  }, [playMode, planShuffle, liveQueue, currentId, isSkipped, sequentialTarget]);

  const findPrevious = useCallback((skipLinks: boolean): PlayTarget | null => {
    const items = liveQueue?.items ?? [];
    const index = items.findIndex(item => item.id === currentId);
    if (index < 0 || listQuery === undefined) return null;
    const playable = (item: QueueWindowItem) => !skipLinks || !isSkipped(item);
    const earlier = items.slice(0, index).findLast(playable);
    if (earlier) return { id: earlier.id, href: `/play/${earlier.id}${listQuery}`, title: earlier.title };
    if (liveQueue?.hasPrevBeyond) {
      return { id: "__beyond_prev__", href: `/play/${currentId}${listQuery}`, title: "이전 영상" };
    }
    if (liveQueue?.hasNextBeyond) {
      return { id: "__beyond_end__", href: `/play/${currentId}${listQuery}`, title: "마지막 영상" };
    }
    const item = items.findLast(playable);
    return item && item.id !== currentId ? { id: item.id, href: `/play/${item.id}${listQuery}`, title: item.title } : null;
  }, [liveQueue, currentId, listQuery, isSkipped]);
  // 버튼에 보이는 이전 영상. 누를 때는 그 순간 화면 밖인지까지 보고 다시 고른다 (goPrevious)
  const previousTarget = useMemo(() => findPrevious(audioOnly), [findPrevious, audioOnly]);
  /**
   * 지금 순서에서 링크 영상을 건너뛸지: 음성만 듣는 중이거나 화면 밖(화면 꺼짐·다른 앱·화면 속 화면)이면.
   * 작은 창을 PC 화면 속 화면 창으로 띄운 경우는 공통 플레이어가 그 창에서 유튜브로 바꿔 트므로 건너뛰지 않는다
   */
  const skipLinkItems = useCallback(() => {
    const video = videoRef.current;
    if (audioOnly) return true;
    if (mini && onMiniLinkTarget && video && video.ownerDocument !== document) return false;
    return isAway(video);
  }, [audioOnly, mini, onMiniLinkTarget]);

  /** 81개 대기열 경계 너머 항목이 필요하면 서버에서 다음·이전 또는 처음·끝 구간을 이어서 가져온다. */
  const resolveBoundaryTarget = useCallback(async (rawTarget: PlayTarget, skipLinks = false): Promise<{ target: PlayTarget; items?: QueueWindowItem[] } | null> => {
    if (!rawTarget.id?.startsWith("__beyond_") || listQuery === undefined) {
      return { target: rawTarget, items: liveQueue?.items };
    }
    const edge = rawTarget.id === "__beyond_start__" ? "start" : rawTarget.id === "__beyond_end__" ? "end" : undefined;
    const params = new URLSearchParams({ listQuery });
    if (edge) params.set("edge", edge);
    else params.set("id", currentIdRef.current);

    const res = await fetch(`/api/play-queue?${params}`, { cache: "no-store" }).catch(() => null);
    const fresh: QueueWindow | null = res?.ok ? await res.json().catch(() => null) : null;
    if (fresh?.items?.length) {
      setLiveQueue(fresh);
      let chosen: QueueWindowItem | undefined;
      const playable = (item: QueueWindowItem) => !skipLinks || !isSkipped(item);
      if (rawTarget.id === "__beyond_next__") {
        const idx = fresh.items.findIndex(i => i.id === currentIdRef.current);
        chosen = idx >= 0 ? fresh.items.slice(idx + 1).find(playable) : undefined;
      } else if (rawTarget.id === "__beyond_prev__") {
        const idx = fresh.items.findIndex(i => i.id === currentIdRef.current);
        chosen = idx > 0 ? fresh.items.slice(0, idx).findLast(playable) : undefined;
      } else if (rawTarget.id === "__beyond_start__") {
        chosen = fresh.items.find(playable);
      } else if (rawTarget.id === "__beyond_end__") {
        chosen = fresh.items.findLast(playable);
      }
      if (chosen) {
        return {
          target: { id: chosen.id, href: `/play/${chosen.id}${fresh.listQuery}`, title: chosen.title },
          items: fresh.items,
        };
      }
    }
    if (rawTarget.id === "__beyond_next__" || rawTarget.id === "__beyond_prev__") {
      const found = await findQueueStep(
        listQuery,
        currentIdRef.current,
        rawTarget.id === "__beyond_prev__" ? "prev" : "next",
        (item, queue) => (!skipLinks || !isSkipped(item) ? { item, queue } : null),
      );
      if (found) {
        setLiveQueue(found.queue);
        return {
          target: { id: found.item.id, href: `/play/${found.item.id}${found.queue.listQuery}`, title: found.item.title },
          items: found.queue.items,
        };
      }
    }
    return null;
  }, [listQuery, liveQueue?.items, isSkipped]);

  /** 서버에 닿을 때까지 기다린다. 그사이 다른 영상을 고르거나 재생 화면을 떠나면 false */
  const waitUntilOnline = useCallback(async (turn: number) => {
    const wasMini = miniRef.current;
    while (!await serverReachable()) {
      if (turn !== transitionRef.current) return false;
      showOsd("통신이 끊겼습니다. 연결되면 넘어갑니다");
      await new Promise(resolve => setTimeout(resolve, ONLINE_RETRY_MS));
    }
    return turn === transitionRef.current && miniRef.current === wasMini;
  }, [showOsd]);

  /** 새로 넘어가기를 시작한다 (먼저 시작해 기다리던 것은 버려진다) */
  const startTransition = useCallback((automatic: boolean) => {
    const turn = ++transitionRef.current;
    if (automatic) automaticTurnRef.current = turn;
    return turn;
  }, []);

  /** 다음 영상의 화면으로 옮긴다. onMove는 실제로 옮기기 직전에 부른다. 통신이 끊긴 채 옮기면 브라우저 오류 화면으로 바뀌므로 연결된 뒤에 옮긴다 */
  const pushWhenOnline = useCallback(async (href: string, automatic = false, onMove?: () => void) => {
    if (!await waitUntilOnline(startTransition(automatic))) return;
    // 끝난 뒤 저절로 넘어가는 중이었는데 기다리는 사이 이 영상을 다시 틀었으면 그대로 둔다
    if (automatic && (sleepTimer?.blocksContinuation() || videoRef.current?.paused === false)) return;
    onMove?.();
    router.push(href);
  }, [router, waitUntilOnline, startTransition, sleepTimer]);
  useEffect(() => () => { transitionRef.current++; }, []);

  /** 같은 <video>에서 선택한 영상으로 바꿔 튼다 (YouTube·외부 페이지는 전용 재생 페이지로 전환) */
  const playInPlace = useCallback(async (target: PlayTarget & { id: string }, queueOverride?: QueueWindow, automatic = false, onMove?: () => void) => {
    // 소리 파일을 기다리는 사이 다른 영상을 고르면 먼저 시작한 넘어가기는 버린다
    const turn = startTransition(automatic);
    // 받아 둔 곡이 아니면 새 소리가 나올 때까지 비므로, 그동안 화면 꺼진 휴대폰이 잠들지 않게
    if (!audioOnly || !audioPreloader.urlOf(target.id)) playSilence();
    let resolved: { target: PlayTarget; items?: QueueWindow["items"] } | null;
    if (target.id.startsWith("__beyond_")) {
      const resolve = () => resolveBoundaryTarget(target, skipLinkItems());
      // 통신이 끊겨 못 찾았으면 연결된 뒤 한 번 더 찾는다
      resolved = await resolve() ?? (await waitUntilOnline(turn) ? await resolve() : null);
      if (turn !== transitionRef.current) return;
    } else {
      resolved = { target, items: queueOverride?.items };
    }
    if (!resolved?.target.id || (automatic && sleepTimer?.blocksContinuation())) return stopSilence();
    const finalTarget = { ...resolved.target, id: resolved.target.id };
    const queueItems = resolved.items ?? liveQueue?.items ?? [];
    const queueItem = queueItems.find(item => item.id === finalTarget.id);

    // YouTube·외부 웹페이지 영상은 <video> 엘리먼트로 재생할 수 없으므로 앱 내 전용 링크 플레이어로 이동한다
    // (작은 창에서 다음이 유튜브면 보고 있던 화면은 그대로 두고 공통 플레이어가 작은 창에서 유튜브로 바꿔 튼다)
    if (queueItem?.externalKind === "youtube" && miniRef.current && onMiniLinkTarget) {
      stopSilence();
      saveProgress(true);
      videoRef.current?.pause();
      onMove?.();
      onMiniLinkTarget(mediaId, queueItem, { items: queueItems, listQuery: queueOverride?.listQuery ?? listQuery ?? "" });
      return;
    }
    if (queueItem?.externalKind === "youtube" || queueItem?.externalKind === "external-page") {
      stopSilence();
      saveProgress(true);
      videoRef.current?.pause();
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch {}
      }
      void pushWhenOnline(continuationHref(finalTarget.href), automatic, onMove);
      return;
    }

    // 다른 목록(영상이 하나뿐인 목록 → 전체 목록)에서 고른 영상이면 이제부터 그 목록을 따른다
    if (queueOverride) setLiveQueue(queueOverride);
    saveProgress(true);
    // A one-item queue keeps the same source URL, so restarting must seek explicitly.
    if (finalTarget.id === currentIdRef.current) {
      const video = videoRef.current;
      if (!video) return stopSilence();
      onMove?.();
      segmentRef.current = null;
      setCountdown(null); setUpNext(null); setCurrentTime(0);
      video.currentTime = 0;
      positionRef.current = { time: 0, playing: true, loaded: true };
      void playVideo(video, () => showOsd("재생 버튼을 눌러 시작하세요"));
      return;
    }

    // 직링크 외부 동영상(.mp4 등)은 /api/stream 720p 변환 없이 원본 URL로 바로 이어 튼다
    if (queueItem?.externalKind === "direct-video" && queueItem.directUrl) {
      if (!miniRef.current && !fsUi && !isAway(videoRef.current)) {
        stopSilence();
        void pushWhenOnline(continuationHref(finalTarget.href), automatic, onMove);
        return;
      }
      onMove?.();
      positionRef.current = { time: 0, playing: true, loaded: true };
      segmentRef.current = null;
      setCountdown(null);
      setUpNext(null);
      setInPlace({ id: finalTarget.id, href: finalTarget.href, title: finalTarget.title, low: false, directUrl: queueItem.directUrl });
      countView(finalTarget.id);
      setSessionMetadata(finalTarget.title, queueItem.poster);
      return;
    }

    // 음성만 듣는 중이면 새 영상도 소리 파일로 (보통 미리 만들어 둠, 만드는 중이면 잠깐 기다리고, 끝내 없으면 아래 화질 규칙대로 영상)
    let audio = false;
    if (audioOnlyRef.current) {
      audio = audioPreloader.isReady(finalTarget.id)
        || await waitForAudioCopy(finalTarget.id, () => turn !== transitionRef.current, () => showOsd("다음 영상 소리 파일을 만드는 중입니다"));
      if (turn !== transitionRef.current) return;
      if (!audioOnlyRef.current) audio = false;
      // 소리 파일이 없는 영상을 화면을 보며 듣는 중이면 여기서 틀지 않고 바로 그 재생 화면으로 (여기서 틀면 화면을 옮기며 두 번 시작한다)
      if (!audio && !miniRef.current && !fsUi && !isAway(videoRef.current)) {
        stopSilence();
        void pushWhenOnline(continuationHref(finalTarget.href), automatic, onMove);
        return;
      }
    }
    // 720p로 보는 중(밖에서 보는 휴대폰 등)이면 새 영상도 사본이 준비돼 있을 때만 720p
    let low = false;
    if (useLow && !audio) {
      const askLow = () => fetch(`/api/media/${finalTarget.id}/low-quality`, { method: "POST", signal: AbortSignal.timeout(AVAILABILITY_TIMEOUT_MS) }).catch(() => null);
      let response = await askLow();
      // 통신이 끊겨 못 물어봤으면 연결된 뒤 다시 묻는다 (그냥 틀면 큰 원본으로 시작한다)
      if (!response && await waitUntilOnline(turn)) response = await askLow();
      if (turn !== transitionRef.current) return;
      low = (await response?.json().catch(() => null))?.status === "ready";
    }
    if (automatic && sleepTimer?.blocksContinuation()) return stopSilence();
    onMove?.();
    // 화질 전환으로 보고 이전 위치로 되돌리지 않도록 처음부터·재생 상태로 둔다 (handleLoadedMetadata)
    positionRef.current = { time: 0, playing: true, loaded: true };
    segmentRef.current = null;
    setCountdown(null);
    setUpNext(null);
    setInPlace({ id: finalTarget.id, href: finalTarget.href, title: finalTarget.title, low, audio });
    const preloadedUrl = audio ? audioPreloader.urlOf(finalTarget.id) : undefined;
    setPreloaded(preloadedUrl ? { id: finalTarget.id, url: preloadedUrl } : null);
    countView(finalTarget.id);
    setSessionMetadata(finalTarget.title, queueItem?.poster);
  }, [resolveBoundaryTarget, skipLinkItems, liveQueue?.items, saveProgress, startTransition, waitUntilOnline, pushWhenOnline, useLow, audioOnly, audioPreloader, fsUi, showOsd, onMiniLinkTarget, mediaId, listQuery, sleepTimer]);

  // 영상이 하나뿐인 목록(영상 1개인 가수의 앨범 등)이면 작은 창의 다음·이전·끝난 뒤는 전체 목록 기준으로 넘어간다
  const singleList = mini && isSingleItemList(liveQueue);
  const stepInFullList = useCallback(async (step: QueueStep, automatic = false) => {
    playSilence();
    const skip = skipLinkItems();
    const found = await findQueueStep(
      "",
      currentIdRef.current,
      step,
      (item, queue) => (item.externalKind !== "external-page" && (!skip || !isSkipped(item)) ? { item, queue } : null),
    );
    if (found) await playInPlace({ id: found.item.id, href: `/play/${found.item.id}${found.queue.listQuery}`, title: found.item.title }, found.queue, automatic);
    else stopSilence();
  }, [playInPlace, skipLinkItems, isSkipped]);

  /** 다음 영상을 페이지 이동 없이 이 플레이어에서 바로 틀지: 작은 창·전체 화면·화면 밖, 그리고 음성만 듣는 중(페이지를 새로 여는 동안 소리가 비지 않게) */
  const stepsInPlace = useCallback(() => mini || fsUi || audioOnly || isAway(videoRef.current), [mini, fsUi, audioOnly]);

  const goQueuedNext = useCallback((automatic = false) => {
    if (pauseForShorts) return false;
    const fromId = currentIdRef.current;
    const item = queuedNext;
    if (!item || item.id === fromId) return false;
    if (skipLinkItems() && isSkipped(item)) return false;
    // 통신을 기다리다 넘어가기가 취소되어도 담아 둔 영상이 사라지지 않게, 실제로 넘어갈 때 목록에서 뺀다
    const onMove = () => takeQueuedNext?.(fromId, item.id);
    const target = { id: item.id, href: `/play/${encodeURIComponent(item.id)}`, title: item.title };
    if (stepsInPlace()) {
      const items = [item, ...(liveQueue?.items.filter(entry => entry.id !== item.id) ?? [])];
      void playInPlace(target, {
        items,
        listQuery: listQuery ?? "",
        total: Math.max(items.length, liveQueue?.total ?? 0),
        hasPrevBeyond: liveQueue?.hasPrevBeyond ?? false,
        hasNextBeyond: liveQueue?.hasNextBeyond ?? false,
      }, automatic, onMove);
    } else {
      void pushWhenOnline(continuationHref(target.href), automatic, onMove);
    }
    return true;
  }, [pauseForShorts, queuedNext, skipLinkItems, isSkipped, takeQueuedNext, stepsInPlace, liveQueue, listQuery, playInPlace, pushWhenOnline]);

  const advanceNext = useCallback((automatic = false) => {
    if (automatic && sleepTimer?.blocksContinuation()) return;
    if (goQueuedNext(automatic)) return;
    if (singleList) return void stepInFullList(playMode === "shuffle" ? "shuffle" : "next", automatic);
    const skip = skipLinkItems();
    const raw = upNext ?? (playMode === "shuffle" ? pickShuffle(skip) ?? (mini ? sequentialTarget(true, skip) : null) : sequentialTarget(true, skip));
    if (!raw) return;
    if (raw.id && stepsInPlace()) {
      void playInPlace({ ...raw, id: raw.id }, undefined, automatic);
    } else if (raw.id?.startsWith("__beyond_")) {
      void resolveBoundaryTarget(raw, skip).then(res => { if (res) void pushWhenOnline(continuationHref(res.target.href), automatic); });
    } else {
      void pushWhenOnline(continuationHref(raw.href), automatic);
    }
  }, [goQueuedNext, singleList, stepInFullList, upNext, playMode, pickShuffle, sequentialTarget, skipLinkItems, resolveBoundaryTarget, pushWhenOnline, mini, stepsInPlace, playInPlace, sleepTimer]);
  const goNext = useCallback(() => advanceNext(), [advanceNext]);

  const goPrevious = useCallback(() => {
    if (singleList) return void stepInFullList("prev");
    const skip = skipLinkItems();
    const target = findPrevious(skip);
    if (!target) return;
    if (target.id && stepsInPlace()) {
      void playInPlace({ ...target, id: target.id });
    } else if (target.id?.startsWith("__beyond_")) {
      void resolveBoundaryTarget(target, skip).then(res => { if (res) void pushWhenOnline(continuationHref(res.target.href)); });
    } else {
      void pushWhenOnline(continuationHref(target.href));
    }
  }, [singleList, stepInFullList, findPrevious, skipLinkItems, stepsInPlace, playInPlace, resolveBoundaryTarget, pushWhenOnline]);

  // 문서 화면 속 화면 버튼과 기본 화면 속 화면·OS 미디어 조작에 같은 대기열을 사용한다.
  const hasNextTarget = hasQueuedNext || (playMode === "shuffle" ? shuffleItems.length > 0 || (mini && Boolean(sequentialTarget(true, audioOnly))) : Boolean(sequentialTarget(true, audioOnly)));
  const canSkipPrevious = !pauseForShorts && (singleList || Boolean(previousTarget));
  const canSkipNext = !pauseForShorts && (singleList || hasNextTarget);
  /** 통째로 받아 둔 소리 파일이 있으면 듣던 위치에서 그것으로 바꾼다 */
  const switchToPreloaded = useCallback((id: string) => {
    const url = audioPreloader.urlOf(id);
    if (!url) return false;
    setPreloaded({ id, url });
    return true;
  }, [audioPreloader]);
  // 음성만 듣는 중이면 지금 곡과 다음 몇 곡을 통째로 받아 둔다: 화면을 끈 채 통신이 끊겨도 끝까지 나오고 다음 곡으로 바로 넘어가도록.
  // 듣는 곡은 받는 중인 소리로 바로 틀고, 받아 둔 것은 끊겼을 때 쓴다 (다음 곡부터는 받아 둔 것으로 튼다).
  // 음악 파일처럼 소리 파일이 따로 없는 곡이 나오는 동안에도 다음 곡은 받아 둔다. 지금 곡의 소리 파일을 만드는 중이면 영상과 회선을 다투지 않게 기다린다
  const queuedNextId = queuedNext?.id;
  const preloadsNext = audioOnly && (Boolean(inPlace) || !waitingForAudio);
  useEffect(() => {
    if (!playingAudioCopy && !preloadsNext) return audioPreloader.keep([]);
    const nextIds = [queuedNextId ?? "", ...upcomingIds()].filter(id => id && !id.startsWith("__") && id !== currentId);
    audioPreloader.keep([...(playingAudioCopy ? [currentId] : []), ...new Set(nextIds)]);
    if (!playingAudioCopy) return;
    // 통신이 끊겨 이미 멈춘 뒤에 다 받아졌으면 그것으로 이어 튼다
    void audioPreloader.loaded(currentId).then(url => { if (url && currentIdRef.current === currentId && videoRef.current?.error) switchToPreloaded(currentId); });
  }, [audioPreloader, playingAudioCopy, preloadsNext, currentId, queuedNextId, upcomingIds, switchToPreloaded]);
  useEffect(() => () => audioPreloader.keep([]), [audioPreloader]);

  // 잠금 화면·알림창에 이 페이지 영상의 제목·인물·썸네일 (화면 밖에서 이어 트는 영상은 넘길 때 따로 넣음)
  useEffect(() => {
    if (!inPlace) setSessionMetadata(title, poster, outfitArtist);
  }, [inPlace, title, poster, outfitArtist]);
  /** 음성만 버튼은 소리 파일을 만들 수 있거나 이미 있는 영상에만 (음악 파일·손님 등은 숨김) */
  const canAudioOnly = isLocalVideo && !inPlace && audioCopy !== "unavailable";
  const miniNextLabel = singleList ? "다음 곡 재생" : !liveQueue?.hasNextBeyond && liveQueue?.items.at(-1)?.id === currentId && (playMode !== "shuffle" || liveQueue.items.length === 1) ? "처음 곡으로 돌아가기" : "다음 곡 재생";
  const miniPreviousLabel = singleList ? "이전 곡 재생" : !liveQueue?.hasPrevBeyond && liveQueue?.items[0]?.id === currentId ? "마지막 곡으로 돌아가기" : "이전 곡 재생";
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session) return;
    const handlers = {
      previoustrack: canSkipPrevious ? goPrevious : null,
      nexttrack: canSkipNext ? goNext : null,
    } as const;
    for (const action of ["previoustrack", "nexttrack"] as const) {
      try { session.setActionHandler(action, handlers[action]); } catch { /* 브라우저가 지원하지 않는 동작 */ }
    }
    return () => {
      try { session.setActionHandler("previoustrack", null); } catch {}
      try { session.setActionHandler("nexttrack", null); } catch {}
    };
  }, [canSkipPrevious, canSkipNext, goPrevious, goNext]);

  // 화면 밖에서 이어 튼 영상이 있으면, 화면 속 화면이 닫히고 이 탭이 보일 때 그 영상의 페이지로 옮긴다.
  // 전체 화면에서 이전·다음으로 넘긴 영상도 전체 화면을 나가면 그 페이지로 옮긴다.
  // 위치를 먼저 저장해야 새 페이지가 이어서 튼다. 숨은 탭에서 옮기면 새 페이지가 보이지 않는 채로 재생되므로 기다린다
  const returningRef = useRef<string | null>(null);
  const returnToPageRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!inPlace || fsUi || mini) {
      returningRef.current = null;
      return;
    }
    const video = videoRef.current;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const returnToPage = async () => {
      if (mini || document.visibilityState !== "visible" || inPip(videoRef.current)) return;
      if (inPlace.audio && inPlace.id === mediaId) {
        // 다른 곡을 듣다 이 화면의 곡으로 돌아왔다. 다른 곡 화면을 여는 중이었으면 이 화면으로 다시 옮겨 그 이동을 멈춘다
        if (returningRef.current && returningRef.current !== mediaId) router.push(inPlace.href);
        returningRef.current = null;
        setAudioCopy("ready");
        setInPlace(null);
        return;
      }
      if (returningRef.current === inPlace.id) return;
      returningRef.current = inPlace.id;
      const saved = saveProgress();
      // 소리 파일은 새 화면이 이 플레이어를 이어받으므로 위치 저장을 기다리지 않는다
      if (!inPlace.audio) await saved;
      // 통신이 끊겼으면 화면은 그대로 두고 재생만 이어 간다
      const reachable = await serverReachable();
      // 기다리는 사이 다른 영상으로 넘어갔거나 효과가 정리되었으면 새 이동을 취소하고 잠금을 푼다.
      // 같은 영상인데 소리에서 영상으로 바뀐 것이면 새로 돈 효과가 이어서 옮긴다
      if (stopped || currentIdRef.current !== inPlace.id) {
        if (returningRef.current === inPlace.id) {
          returningRef.current = null;
          returnToPageRef.current?.();
        }
        return;
      }
      if (!reachable) {
        returningRef.current = null;
        clearTimeout(retryTimer);
        if (!stopped) retryTimer = setTimeout(returnToPage, ONLINE_RETRY_MS);
        return;
      }
      if (inPlace.audio) onHandoff?.(inPlace.id);
      router.push(inPlace.href);
    };
    returnToPageRef.current = () => void returnToPage();
    // 전체 화면을 막 나온 경우처럼 이미 화면에 보이고 화면 속 화면도 아니면 바로 옮긴다
    void returnToPage();
    document.addEventListener("visibilitychange", returnToPage);
    video?.addEventListener("leavepictureinpicture", returnToPage);
    return () => {
      stopped = true;
      returnToPageRef.current = null;
      clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", returnToPage);
      video?.removeEventListener("leavepictureinpicture", returnToPage);
    };
  }, [inPlace, fsUi, router, saveProgress, mini, onHandoff, mediaId]);

  // 장면 막대·챕터·가사에서 그 시각으로 옮긴다
  const seekTo = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(Number.isFinite(video.duration) ? video.duration : Infinity, seconds));
    positionRef.current.time = video.currentTime;
    setCurrentTime(video.currentTime);
    setCountdown(null);
  }, []);

  // 탐색 미리보기가 아직 없으면 서버가 뒤에서 만들게 한다 (다 되면 다음 재생부터 보임)
  const hasPreview = Boolean(preview);
  useEffect(() => {
    if (!isLocalVideo || hasPreview) return;
    fetch(`/api/media/${mediaId}/preview`, { method: "POST" }).catch(() => {});
  }, [mediaId, hasPreview, isLocalVideo]);

  // 720p 사본이 없으면 처음 재생할 때 만들기 시작하고, 다 될 때까지 가끔 물어본다 (다 되면 필요할 때 바로 바꿔 틂)
  useEffect(() => {
    if (!isLocalVideo || lowQualityReady) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const res = await fetch(`/api/media/${mediaId}/low-quality`, { method: "POST" }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (stopped) return;
      const temporary = !res || res.status >= 500 || Boolean(data?.temporary);
      const status: LowQualityStatus = temporary
        ? "pending"
        : data?.status === "ready" || data?.status === "pending" ? data.status : "unavailable";
      setLowStatus(status);
      if (status === "pending") timer = setTimeout(check, LOW_QUALITY_POLL_MS);
    };
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [mediaId, lowQualityReady, isLocalVideo]);

  // 480p가 필요해지면(직접 고름·720p도 끊김) 그때 만들기 시작하고, 다 될 때까지 가끔 물어본다
  const low480Settled = low480 === "ready" || low480 === "unavailable";
  useEffect(() => {
    if (!wants480 || low480Settled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const res = await fetch(`/api/media/${mediaId}/low-quality?height=480`, { method: "POST" }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (stopped) return;
      const temporary = !res || res.status >= 500 || Boolean(data?.temporary);
      const status: LowQualityStatus = temporary
        ? "pending"
        : data?.status === "ready" || data?.status === "pending" ? data.status : "unavailable";
      setLow480(status);
      if (status === "pending") timer = setTimeout(check, LOW_QUALITY_POLL_MS);
    };
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [mediaId, wants480, low480Settled]);

  const changeQuality = (value: QualityPref) => {
    setQuality(value);
    savePrefs({ quality: value });
    // 직접 고르면 끊김으로 내린 기억은 지운다. 자동을 다시 고르면 720p부터 다시 판단한다
    saveAutoLow(null);
    if (value === "auto") setStruggling480(false);
    if (value === "480p" && (low480 === "idle" || low480 === "pending")) setQualityNotice("480p를 만드는 중입니다. 다 되면 바꿔 드릴게요");
  };

  // 화질을 바꾼 뒤 안내는 잠깐만 보여 준다 (만드는 중 안내는 바뀔 때까지 남김)
  useEffect(() => {
    if (!qualityNotice || waitingFor720 || waitingFor480 || waitingForAudio) return;
    const timer = setTimeout(() => setQualityNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [qualityNotice, waitingFor720, waitingFor480, waitingForAudio]);

  // 음성만 듣기를 켜면 소리 파일을 그때 만들고, 다 될 때까지 가끔 물어본다 (720p 사본이 있으면 몇 초면 끝남)
  const audioCopySettled = audioCopy === "ready" || audioCopy === "unavailable";
  useEffect(() => {
    if (!wantsAudio || audioCopySettled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const answer = await requestAudioCopy(mediaId);
      if (stopped) return;
      // 이번에 확인하지 못했으면 포기하지 않고 만드는 중으로 보고 다시 물어본다
      const status: LowQualityStatus = answer === "retry" ? "pending" : answer === "missing" ? "unavailable" : answer;
      setAudioCopy(status);
      if (status === "unavailable") setQualityNotice("이 영상은 소리 파일을 만들 수 없어 영상으로 재생합니다");
      // 짧은 영상이 많아 화질 사본보다 자주 물어본다
      if (status === "pending") timer = setTimeout(check, AUDIO_COPY_POLL_MS);
    };
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [mediaId, wantsAudio, audioCopySettled]);

  const changeAudioOnly = (on: boolean) => {
    audioOnlyRef.current = on;
    setAudioOnly(on);
    // 끄면 받아 둔 소리 파일을 버리므로(audioPreloader.keep) 그 주소도 함께 잊는다
    if (!on) setPreloaded(null);
    savePrefs({ audioOnly: on });
    if (on && (audioCopy === "idle" || audioCopy === "pending")) setQualityNotice("소리 파일을 만드는 중입니다. 다 되면 음성만 듣기로 바꿔 드릴게요");
    else if (!on && waitingForAudio) setQualityNotice("");
  };

  // ── 키보드 단축키 ──────────────────────────────────────────────
  useEffect(() => {
    if (mini) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (blocksShortcut(e)) return;
      // 버튼·링크에서 누른 Space/Enter는 그 요소의 동작을 따른다
      if ((e.key === " " || e.key === "Enter") && ["BUTTON", "A", "SUMMARY"].includes((e.target as HTMLElement).tagName)) return;
      const video = videoRef.current;
      if (!video) return;

      if (e.shiftKey && (e.key === "N" || e.key === "n")) {
        e.preventDefault();
        goNext();
        return;
      }
      if (e.shiftKey && (e.key === "P" || e.key === "p")) {
        e.preventDefault();
        goPrevious();
        return;
      }

      const speedIndex = SPEEDS.indexOf(speed);
      const handlers: Record<string, () => void> = {
        " ": togglePlay,
        k: togglePlay,
        ArrowLeft: () => seekBy(-5),
        ArrowRight: () => seekBy(5),
        j: () => seekBy(-10),
        l: () => seekBy(10),
        ArrowUp: () => { video.muted = false; video.volume = Math.min(1, video.volume + 0.1); showOsd(`음량 ${Math.round(video.volume * 100)}%`); },
        ArrowDown: () => { video.volume = Math.max(0, video.volume - 0.1); showOsd(`음량 ${Math.round(video.volume * 100)}%`); },
        m: toggleMute,
        f: toggleFullscreen,
        t: toggleTheater,
        i: togglePip,
        c: toggleCaptions,
        ">": () => changeSpeed(SPEEDS[Math.min(SPEEDS.length - 1, speedIndex + 1)] ?? 1),
        "<": () => changeSpeed(SPEEDS[Math.max(0, speedIndex - 1)] ?? 1),
        "?": () => setShowHelp(v => !v),
      };
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (/^[0-9]$/.test(key) && video.duration) {
        e.preventDefault();
        video.currentTime = (video.duration * Number(key)) / 10;
        showOsd(`${Number(key) * 10}%`);
        return;
      }
      const handler = handlers[key];
      if (handler) {
        e.preventDefault();
        handler();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [speed, togglePlay, seekBy, toggleMute, toggleFullscreen, toggleTheater, togglePip, toggleCaptions, changeSpeed, goNext, goPrevious, showOsd, mini]);

  // ── 끝난 뒤 자동으로 다음 영상 ─────────────────────────────────
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      // 통신을 기다리는 동안 이 효과가 다시 돌아 여러 번 넘기지 않도록 카운트다운을 먼저 닫는다
      const timer = setTimeout(() => { setCountdown(null); advanceNext(true); }, 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => setCountdown(c => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown, advanceNext]);

  useLayoutEffect(() => sleepTimer?.registerPlaybackStop(() => {
    pauseHere();
    positionRef.current.playing = false;
    setPlaying(false);
    setCountdown(null);
    setUpNext(null);
    showOsd("취침 타이머로 재생을 멈췄습니다");
  }), [sleepTimer, showOsd, pauseHere]);

  // 문서 PiP 등으로 <video>가 다른 창으로 옮겨져 있어도 /shorts 진입 시 즉시 일시정지한다
  useEffect(() => {
    if (pauseForShorts) pauseHere();
  }, [pauseForShorts, pauseHere]);

  // 멈춘 뒤에도 잠깐 "재생 중"으로 알리므로 잠금 화면·이어폰의 일시정지는 직접 받아 구분한다
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session) return;
    session.setActionHandler("pause", pauseHere);
    return () => {
      session.setActionHandler("pause", null);
      sessionStopped();
    };
  }, [pauseHere]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    endRecovery();
    setArtworkSource(video.videoWidth === 0 ? videoSrc : undefined);
    setDuration(Number.isFinite(video.duration) ? video.duration : undefined);
    // 새 영상을 불러오면 재생 속도가 기본값으로 돌아가므로 다시 맞춘다
    video.playbackRate = speed;
    const previous = positionRef.current;
    positionRef.current = { ...previous, loaded: true };
    if (previous.loaded) {
      // 화질을 바꿔 다시 불러온 경우·화면 밖에서 다음 영상으로 바꾼 경우: 기억한 위치에서, 멈춰 있었으면 멈춘 채로 (autoPlay 무시).
      // 숨은 탭에서는 소리 켠 재생이 막힐 수 있어 막히면 음소거로 재생한다
      video.currentTime = previous.time;
      setCurrentTime(previous.time);
      if (previous.playing) void playVideo(video, () => showOsd("소리 켜짐 · 재생 버튼을 눌러 시작하세요"));
      else video.pause();
      return;
    }
    if (startAt !== undefined && startAt >= 0 && startAt < video.duration) {
      video.currentTime = startAt;
      positionRef.current.time = startAt;
      setCurrentTime(startAt);
    } else if (resumeFrom > 0 && resumeFrom < video.duration) {
      video.currentTime = resumeFrom;
      positionRef.current.time = resumeFrom;
      setCurrentTime(resumeFrom);
      setResumeNotice(true);
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = setTimeout(() => setResumeNotice(false), 6000);
    }
    if (pipHandoffAutoPlayRef.current) {
      pipHandoffAutoPlayRef.current = false;
      if (!pauseForShorts && !sleepTimer?.blocksContinuation() && video.paused) {
        void playVideo(video, () => showOsd("소리 켜짐 · 재생 버튼을 눌러 시작하세요"));
      }
    }
  };

  // 다시 불러오는 중(readyState 0)에는 위치가 0으로 돌아가므로 기억하지 않는다
  const rememberPosition = () => {
    const video = videoRef.current;
    if (video && !video.error && video.readyState > 0 && positionRef.current.loaded) positionRef.current = { time: video.currentTime, playing: !video.paused, loaded: true };
  };

  const handleTimeUpdate = () => {
    if (sleepTimer?.checkDeadline()) return;
    const video = videoRef.current;
    rememberPosition();
    if (parsedLyrics.cues.length || showSegments || showSceneBar || reactions.buckets.length > 0 || outfitList.length > 0 || auto.cueCount > 0) {
      setCurrentTime(video?.currentTime ?? 0);
    }
    if (Date.now() - lastSavedRef.current > PROGRESS_SAVE_INTERVAL_MS) saveProgress();
    const segment = segmentRef.current;
    // 탐색 중(seeking)에도 timeupdate가 오므로, 직접 끝 너머로 옮긴 경우는 handleSeeking이 구간을 해제한다
    if (video && segment && !video.seeking && video.currentTime >= segment.endSec) {
      segmentRef.current = null;
      pauseHere();
      showOsd("구간 끝");
    }
  };

  // 구간만 한 번 재생 (도중에 구간 밖으로 옮기면 handleSeeking에서 해제)
  const playSegment = (marker: Marker) => {
    const video = videoRef.current;
    if (!video) return;
    segmentRef.current = marker;
    video.currentTime = marker.startSec;
    setCurrentTime(marker.startSec);
    setCountdown(null);
    video.play().catch(() => {});
    showOsd(marker.label);
  };

  const handleSeeking = () => {
    lastSeekRef.current = Date.now();
    const time = videoRef.current?.currentTime ?? 0;
    const segment = segmentRef.current;
    if (segment && (time < segment.startSec - 0.5 || time >= segment.endSec)) segmentRef.current = null;
  };

  /** 다시 재생할 수 있게 됐으면 진행 중인 확인을 그만두고 안내를 닫는다 */
  const endRecovery = () => {
    if (!activeRecovery && !recoveryRequest.current) return;
    recoveryRequest.current?.abort();
    recoveryRequest.current = null;
    setRecovery(null);
  };

  /** 휴대폰에서는 연결이 오류 없이 조용히 끊겨 다시 연결돼도 계속 기다리기만 할 수 있다. 더 받는 것이 없으면 직접 다시 불러온다 */
  const watchSilentStall = (video: HTMLVideoElement) => {
    clearTimeout(stallTimerRef.current);
    const received = bufferedEnd(video);
    const time = video.currentTime;
    const last = stallReloadRef.current;
    const reloads = last?.key === recoveryKey && Math.abs(last.time - time) < 1 ? last.count : 0;
    stallTimerRef.current = setTimeout(() => {
      if (videoRef.current !== video || video.paused || video.error || video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA || recoveryRequest.current) return;
      if (bufferedEnd(video) > received) return watchSilentStall(video);
      stallReloadRef.current = { key: recoveryKey, time, count: reloads + 1 };
      rememberPosition();
      void checkPlaybackRecovery(true);
    }, SILENT_STALL_MS * 2 ** Math.min(reloads, MAX_STALL_DOUBLINGS));
  };

  // 자동 화질에서 자꾸 끊기면 한 단계씩 내린다: 원본 → 720p → 480p (720p를 만들 수 없는 원본이면 바로 480p)
  const handleWaiting = () => {
    const video = videoRef.current;
    if (playingAudioCopy && !preloadedSrc && video && positionRef.current.loaded) {
      rememberPosition();
      if (switchToPreloaded(currentId)) return;
    }
    // 화면 밖에서 이어 트는 영상은 이 페이지 영상의 화질 판단과 섞지 않는다
    // 음성만 듣는 중에는 영상 화질을 내릴 일이 없다
    if (!video || activeRecovery || recoveryRequest.current || inPlace || useAudio || quality !== "auto" || struggling480 || video.currentTime < 1 || Date.now() - lastSeekRef.current < SEEK_GRACE_MS) return;
    const to720 = lowTier === null && effectiveLowStatus !== "unavailable";
    if (!to720 && low480 === "unavailable") return;
    // 720p를 만드는 중이면 다 될 때까지 기다린다 (그 사이 끊김으로 480p까지 건너뛰지 않음)
    if (waitingFor720) return;
    const now = Date.now();
    stallsRef.current = [...stallsRef.current.filter(t => now - t < STALL_WINDOW_MS), now];
    if (stallsRef.current.length < STALLS_TO_DOWNGRADE) return;
    // 바꾼 뒤의 끊김만 다음 단계 판단에 센다
    stallsRef.current = [];
    if (to720) {
      setStruggling(true);
      saveAutoLow(720);
      setQualityNotice(effectiveLowStatus === "ready" ? "끊김이 있어 720p로 바꿉니다" : "끊김이 있어 720p를 만드는 중입니다. 다 되면 바꿔 드릴게요");
      return;
    }
    setStruggling480(true);
    saveAutoLow(480);
    const from = lowTier === 720 ? "720p도 끊겨" : "끊김이 있어";
    setQualityNotice(low480 === "ready" ? `${from} 480p로 바꿉니다` : `${from} 480p를 만드는 중입니다. 다 되면 바꿔 드릴게요`);
  };

  // 원본을 이 기기에서 열 수 없으면(아이폰의 .mkv·AV1 등) 720p로
  const applyCodecFallback = () => {
    // 화면 밖에서 이어 트는 영상: 720p 사본이 안 열리면 원본으로 한 번만 다시 시도한다
    if (inPlace) {
      if (inPlace.audio) {
        setInPlace({ ...inPlace, audio: false });
        return true;
      }
      if (!inPlace.low) return false;
      setInPlace({ ...inPlace, low: false });
      return true;
    }
    // 소리 파일이 열리지 않으면 영상으로 돌아간다
    if (useAudio) {
      setAudioCopy("unavailable");
      setQualityNotice("소리 파일을 열 수 없어 영상으로 재생합니다");
      return true;
    }
    if (useLow || quality === "original" || effectiveLowStatus === "unavailable") return false;
    setStruggling(true);
    setQualityNotice(effectiveLowStatus === "ready" ? "이 기기에서 열 수 없는 형식이라 720p로 바꿉니다" : "이 기기에서 열 수 없는 형식이라 720p를 만드는 중입니다. 잠시 뒤 자동으로 재생됩니다");
    return true;
  };

  const checkPlaybackRecovery = async (manual = false) => {
    const video = videoRef.current;
    if (!video || !videoSrc?.startsWith("/api/stream")) return;
    if (recoveryRequest.current && !manual) return;
    recoveryRequest.current?.abort();
    const controller = new AbortController();
    recoveryRequest.current = controller;
    const showRecovery = (state: PlaybackRecoveryState) => {
      setRecovery({ key: recoveryKey, state });
      if (state.phase === "stopped") stopSilence();
    };
    if (positionRef.current.playing && stepsInPlace()) playSilence();
    setResumeNotice(false);
    showRecovery({ phase: "checking" });
    const result = await probeWhenOnline(
      // 연결이 조용히 끊기면 답이 영영 오지 않으므로 기다릴 만큼만 기다린다
      signal => Promise.race([fetchPlaybackAvailability(currentId, signal), new Promise<null>(resolve => setTimeout(() => resolve(null), AVAILABILITY_TIMEOUT_MS))]),
      controller.signal,
      availability => showRecovery({ phase: "retrying", availability }),
      () => showRecovery({ phase: "offline" }),
      serverReachable,
    );
    if (!result || controller.signal.aborted || recoveryRequest.current !== controller || videoRef.current !== video) return;
    // 받다가 끊긴 오류(code 2): 확인하는 사이 다시 연결된 짧은 끊김을 "열 수 없는 형식"으로 보고 화질을 바꾸지 않도록, 같은 파일을 몇 번 더 불러 본다
    if ((playingAudioCopy || video.error?.code === 2) && !manual && !result.shouldReload && result.availability?.status === "available") {
      const last = reloadRef.current;
      const count = last?.key === recoveryKey && Date.now() - last.at < RELOAD_RESET_MS ? last.count : 0;
      if (count < RELOAD_DELAYS_MS.length) {
        await new Promise(resolve => setTimeout(resolve, RELOAD_DELAYS_MS[count]));
        if (controller.signal.aborted || recoveryRequest.current !== controller || videoRef.current !== video) return;
        reloadRef.current = { key: recoveryKey, count: count + 1, at: Date.now() };
        recoveryRequest.current = null;
        showRecovery({ phase: "reloading" });
        video.load();
        return;
      }
    }
    if (!video.error && result.availability?.status === "available") {
      let received: number;
      do {
        received = bufferedEnd(video);
        await new Promise(resolve => setTimeout(resolve, REVIVE_WAIT_MS));
        // 재생할 만큼 받았으면 onCanPlay가 이미 그만뒀다. 아직 모자라도 다시 들어오고 있으면 계속 기다린다
        if (controller.signal.aborted || recoveryRequest.current !== controller || videoRef.current !== video) return;
      } while (bufferedEnd(video) > received);
    }
    recoveryRequest.current = null;
    // 이어 틀던 순서에서 만난 파일 없는 영상은 여기서 멈추지 않고 다음으로 넘어간다 (직접 연 화면에서는 아래 안내를 보여 준다)
    if (result.availability?.status === "missing" && inPlace && stepsInPlace() && hasNextTarget && (playMode === "sequential" || playMode === "shuffle")) {
      markMissing(currentId);
      setRecovery(null);
      advanceNext(true);
      return;
    }
    if (result.availability?.status !== "available") {
      showRecovery({ phase: "stopped", availability: result.availability });
    } else if (result.shouldReload || manual) {
      stallsRef.current = [];
      lastSeekRef.current = Date.now();
      showRecovery({ phase: "reloading" });
      video.load();
    } else if (applyCodecFallback()) {
      setRecovery(null);
    } else {
      showRecovery({ phase: "stopped", availability: result.availability });
    }
  };

  const handleError = () => {
    const video = videoRef.current;
    if (!video?.error || video.error.code === 1 || !videoSrc?.startsWith("/api/stream")) return;
    const position = positionRef.current;
    if (!activeRecovery && position.loaded && Number.isFinite(video.currentTime) && video.currentTime > 0) {
      positionRef.current = { ...position, time: video.currentTime };
    }
    if (preloadedSrc) {
      // 받아 둔 파일이 열리지 않으면 버리고 서버에서 받으며 튼다
      audioPreloader.discard(currentId);
      setPreloaded(null);
      return;
    }
    if (playingAudioCopy && switchToPreloaded(currentId)) return;
    void checkPlaybackRecovery();
  };

  const handleEnded = () => {
    setPlaying(false);
    saveProgress();
    if (sleepTimer?.trackEnded()) return;
    if (playMode === "repeat") {
      const video = videoRef.current;
      if (video) {
        video.currentTime = 0;
        video.play().catch(() => {});
      }
      return;
    }
    if (goQueuedNext(true)) return;
    if (singleList && (playMode === "sequential" || playMode === "shuffle")) {
      void stepInFullList(playMode === "shuffle" ? "shuffle" : "next", true);
      return;
    }
    const skip = skipLinkItems();
    const target = playMode === "sequential" ? sequentialTarget(true, skip) : playMode === "shuffle" ? pickShuffle(skip) ?? (mini ? sequentialTarget(true, skip) : null) : null;
    if (!target) return sessionStopped();
    // 화면 속 화면·다른 창에서 보는 중이면 카운트다운 화면이 보이지 않고(숨은 탭은 타이머도 늦어짐)
    // 페이지를 바꾸면 화면 속 화면 창이 닫히므로, 같은 플레이어에서 바로 다음 영상을 튼다. 음성만 듣는 중에도 소리가 비지 않게 바로 넘어간다
    if (target.id && (mini || audioOnly || isAway(videoRef.current))) {
      void playInPlace({ ...target, id: target.id }, undefined, true);
      return;
    }
    if (target.id?.startsWith("__beyond_")) {
      void resolveBoundaryTarget(target, skip).then(res => {
        if (!res || sleepTimer?.blocksContinuation()) return;
        setUpNext(res.target);
        setCountdown(AUTO_NEXT_SECONDS);
      });
      return;
    }
    setUpNext(target);
    setCountdown(AUTO_NEXT_SECONDS);
  };

  const cancelUpNext = () => {
    cancelAutomaticTurn();
    setCountdown(null);
    setUpNext(null);
  };

  const restart = () => {
    const video = videoRef.current;
    if (video) video.currentTime = 0;
    setResumeNotice(false);
  };

  const changePlayMode = (mode: PlayMode) => {
    setPlayMode(mode);
    savePlayMode(mode);
    cancelUpNext();
  };

  // 넘기기 버튼: 뒤로·앞으로 두 묶음. 10초는 둥근 화살표로 크게, 1분·10분은 ≪·≫ 칩으로 작게 (방향은 부호 대신 아이콘·위치로)
  const seekButton = (delta: number) => {
    const back = delta < 0;
    const amount = seekAmount(delta);
    const label = `${amount} ${back ? "뒤로" : "앞으로"}`;
    if (Math.abs(delta) === MAIN_SEEK_SECONDS) {
      const icon = <Icon name={back ? "rotateCcw" : "rotateCw"} size={30} strokeWidth={1.8} />;
      return (
        <button key={delta} type="button" className="btn btn-ghost btn-sm seek-btn is-main" onClick={() => seekBy(delta)} aria-label={label} title={label}>
          {back && icon}
          <span className="seek-btn-num" aria-hidden="true">{Math.abs(delta)}<span className="seek-btn-unit">초</span></span>
          {!back && icon}
        </button>
      );
    }
    return (
      <button key={delta} type="button" className="btn btn-ghost btn-sm seek-btn" onClick={() => seekBy(delta)} aria-label={label} title={label}>
        {back && <Icon name="chevronsLeft" size={14} />}
        <span aria-hidden="true">{amount}</span>
        {!back && <Icon name="chevronsRight" size={14} />}
      </button>
    );
  };
  const seekButtons = (
    <>
      <span className="seek-group is-back">{SEEK_STEPS.filter(d => d < 0).map(seekButton)}</span>
      <span className="seek-group is-forward">{SEEK_STEPS.filter(d => d > 0).map(seekButton)}</span>
    </>
  );

  const currentCue = parsedLyrics.cues[lyricIndex];
  const lyricsOverlay = showLyrics && currentCue?.text ? (
    <div className={`player-current-lyrics${fsUi && fsControls ? " is-above-seek" : ""}`} aria-label="현재 재생 가사">
      <p className="player-current-lyrics-text">{currentCue.text}</p>
      {currentCue.estimated && <span className="player-current-lyrics-label">추정 시간</span>}
    </div>
  ) : null;

  const returnToVideo = async () => {
    if (!inPlace && onRestoreMini?.()) return;
    if (inPlace) await saveProgress();
    if (!await waitUntilOnline(++transitionRef.current)) return;
    if (inPlace?.audio) onHandoff?.(inPlace.id);
    router.push(inPlace?.href ?? `/play/${mediaId}${listQuery ?? ""}`);
  };

  usePlayerGestures(frameRef, {
    enabled: !pipActive && !nativeFullscreen,
    mediaKey: `${videoSrc}:${mini}:${fsUi}`,
    controlInset: 58,
    seek: mini ? undefined : seekBy,
    hold: mini ? undefined : () => {
      const video = videoRef.current;
      if (!video || video.paused || video.readyState === 0) return;
      showOsd("2× 재생");
      return beginTemporaryPlaybackRate(() => video.playbackRate, rate => { video.playbackRate = rate; });
    },
    previous: !mini && !fsUi && canSkipPrevious ? goPrevious : undefined,
    next: !mini && !fsUi && canSkipNext ? goNext : undefined,
    minimize: fsUi ? undefined : onMinimize,
    restore: mini ? () => void returnToVideo() : undefined,
  });
  usePlayerGestures(miniTitleRef, { enabled: mini, mediaKey: currentId, restore: () => void returnToVideo() });
  const playModeOptions = (Object.keys(PLAY_MODES) as PlayMode[]).map(mode => {
    const unavailable = (mode === "sequential" && !sequentialTarget(true)) || (mode === "shuffle" && !shuffleItems.length);
    return <option key={mode} value={mode} disabled={unavailable}>{PLAY_MODES[mode]}{unavailable ? (mode === "sequential" ? " (다음 영상 없음)" : " (목록 없음)") : ""}</option>;
  });

  // key: 플레이어를 이어받아 영상만 바뀌어도 이전 영상의 편집 상태가 남지 않게 새로 만든다
  const sceneOverview = (<Fragment key={mediaId}>
      <TranscriptPanel mediaId={mediaId} currentTime={currentTime} onSeek={seekTo} onChanged={() => void auto.refresh()} />

      {(showSceneBar || reactions.buckets.length > 0 || outfitList.length > 0) && duration ? (
        <SceneBar
          bookmarkKey={bookmarkUserId ? `${bookmarkUserId}:${currentId}` : undefined}
          duration={duration}
          currentTime={currentTime}
          chapters={chapterList}
          segments={segments}
          preview={preview}
          reactions={reactions.buckets}
          outfits={outfitList}
          volumeKeys
          onSeek={sec => {
            reactions.showAt(sec);
            seekTo(sec);
          }}
        />
      ) : null}
  </Fragment>);
  const sceneExtras = (<Fragment key={mediaId}>
      {!mini && !inPlace && (
        <ReactionBar
          buckets={reactions.buckets}
          total={reactions.total}
          duration={duration ?? 0}
          currentTime={currentTime}
          showOverlay={reactions.showOverlay}
          sending={reactions.sending}
          onToggleOverlay={() => reactions.setShowOverlay(v => !v)}
          onStamp={emoji => void reactions.stamp(emoji, videoRef.current?.currentTime ?? currentTime)}
          onSeek={sec => {
            reactions.showAt(sec);
            seekTo(sec);
          }}
        />
      )}

      <ChapterList
        mediaId={mediaId}
        chapters={chapterList}
        currentTime={currentTime}
        canEdit={canEditMarkers}
        duration={duration}
        hasSourceUrl={hasSourceUrl}
        getTime={() => videoRef.current?.currentTime ?? 0}
        onJump={chapter => {
          seekTo(chapter.startSec);
          videoRef.current?.play().catch(() => {});
        }}
        onRemoved={id => setChapterList(list => list.filter(c => c.id !== id))}
        onChaptersChange={setChapterList}
      />

      {showSegments && (
        <SegmentMarkers
          mediaId={mediaId}
          markers={segments}
          onChange={setSegments}
          currentTime={currentTime}
          canEdit={canEditMarkers}
          getTime={() => videoRef.current?.currentTime ?? 0}
          onPlay={playSegment}
        />
      )}

      {!inPlace && parsedLyrics.text && showLyrics && <LyricsPanel mediaId={mediaId} lyrics={parsedLyrics} activeIndex={lyricIndex} offsetMs={offsetMs} savedOffsetMs={savedOffsetMs} canEdit={canEditLyrics} canAutoSync={isLocalVideo} onOffsetSaved={setSavedOffsetMs}
        onOffsetChange={setOffsetMs} onSeek={seekTo} title={title} duration={duration} dirty={parsedLyrics.text !== savedLyrics}
        onLyricsChange={value => { setLyricsDraft(value); setOffsetMs(0); }} onLyricsSaved={value => { setSavedLyrics(value); setLyricsDraft(null); }} onRevert={() => { setLyricsDraft(null); setOffsetMs(savedOffsetMs); }} />}

      {isLocalVideo && (
        <OutfitPanel mediaId={mediaId} initialOutfits={outfitList} artist={outfitArtist} canEdit={canEditMarkers} aiConfigured={outfitAiConfigured} webConfigured={outfitWebConfigured} sourceConfigured={outfitSourceConfigured}
          getTime={() => videoRef.current?.currentTime ?? 0} onSeek={time => { seekTo(time); videoRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }} onChange={setOutfitList} />
      )}
  </Fragment>);
  const playHeader = header && <Fragment key={mediaId}>{header}</Fragment>;

  return (
    <div ref={playerRef} className={`player${compactPlayer ? " local-player-compact" : ""}${theater ? " is-theater" : ""}${cinema ? " is-cinema" : ""}`}
      onPointerMove={cinema ? revealCinemaControls : undefined} onPointerDown={cinema ? revealCinemaControls : undefined}>
      <div className="cinema-video-stage">
      {!mini && !pipActive && !fsUi && !nativeFullscreen && <AmbientLight level={ambientLevel} videoRef={videoRef} src={videoSrc} poster={currentPoster} />}
      <div className={`video-frame${pseudoFullscreen ? " is-pseudo-fullscreen" : ""}`} ref={frameRef} data-caption-bg={captionBg}
        onPointerDown={event => {
          if (fsUi) handleFsPointerDown(event);
          else if (touchDevice) revealTouchUi();
        }}
        onPointerMove={fsUi ? handleFsPointerMove : undefined}>
        {/* 기본 재생 막대의 전체 화면 버튼(음량 오른쪽)은 <video>만 키운다. 그때 넘기기·가사는 아래 .player-fs-layer를 맨 위 층으로 띄워 보인다(fullscreenchange 처리).
            틀이 전체 화면(창 크기 포함)일 때는 그 버튼이 다시 <video>만 키우므로 숨기고 오른쪽 위 끝내기 버튼을 쓴다 */}
        {/* 문서 화면 속 화면 창으로 <video>만 옮겼다 돌려놓는 자리 (React가 그리는 다른 요소와 섞이지 않게 따로 둔다) */}
        <div className={`video-host${showArtwork ? " has-cinema-artwork" : ""}`} ref={videoHostRef}>
        <video
          ref={videoRef}
          className="video-el"
          controls={!pauseForShorts}
          controlsList={fullscreen || pseudoFullscreen || touchDevice ? "nofullscreen" : undefined}
          autoPlay
          muted={isMuted}
          playsInline
          src={preloadedSrc ?? videoSrc}
          poster={currentPoster}
          onLoadedMetadata={handleLoadedMetadata}
          onResize={event => {
            if (event.currentTarget.readyState >= HTMLMediaElement.HAVE_METADATA) {
              setArtworkSource(event.currentTarget.videoWidth === 0 ? videoSrc : undefined);
            }
          }}
          onTimeUpdate={handleTimeUpdate}
          onSeeking={handleSeeking}
          onSeeked={() => setCurrentTime(videoRef.current?.currentTime ?? 0)}
          onWaiting={event => {
            if (!preloadedSrc) watchSilentStall(event.currentTarget);
            handleWaiting();
          }}
          onCanPlay={event => {
            // 확인하는 사이 끊겼던 연결이 스스로 되살아난 경우: 다시 불러오면 재생이 또 끊긴다
            if (event.currentTarget.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) endRecovery();
          }}
          onError={handleError}
          onPause={() => {
            sessionPaused();
            setPlaying(false);
            rememberPosition();
            saveProgress();
          }}
          onPlaying={stopSilence}
          onEnded={handleEnded}
          onPlay={() => {
            if (sleepTimer?.playbackStarted() === false) return;
            sessionPlaying();
            if (viewingRef.current?.id !== currentId) viewingRef.current = { id: currentId, startedAt: Date.now() };
            setPlaying(true);
            rememberPosition();
            setCountdown(null);
          }}
          onVolumeChange={() => {
            const video = videoRef.current;
            if (!video || !audioPrefsReady.current) return;
            setIsMuted(video.muted);
            savePrefs({ muted: video.muted, volume: video.volume });
          }}
        >
          {/* 화면 밖에서 다른 영상을 이어 트는 동안에는 이 페이지 영상의 자막·가사를 붙이지 않는다 (PiP 창에 자막이 보이므로) */}
          {!inPlace && allSubtitles.map(track => (
            <track key={track.lang} kind="subtitles" src={track.src} srcLang={track.lang} label={track.label} />
          ))}
          {!inPlace && parsedLyrics.cues.length > 0 && <track ref={lyricTrackRef} kind="captions" label="가사" />}
        </video>
        </div>
        {showArtwork && !docPip && (
          // eslint-disable-next-line @next/next/no-img-element -- Artwork follows the currently playing file.
          <img className="cinema-artwork" src={currentPoster} alt="" />
        )}

        {isMuted && (
          <button type="button" onClick={toggleMute} className="unmute-btn" title="소리 켜기 (M)">
            <Icon name="volumeX" size={16} />
            <span>소리 켜기</span>
          </button>
        )}

        {osd && <div className="player-osd" aria-hidden="true">{osd}</div>}
        {!mini && !inPlace && <ReactionOverlay items={reactions.floating} />}
        {activeOutfitToast && (
          <div className="player-outfit-toast" role="region" aria-label="이 장면 착장 안내">
            <button type="button" className="player-outfit-toast-body" onClick={() => {
              setDismissedOutfitToast(activeOutfitToast.id);
              jumpToOutfitPanel();
            }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 착장 썸네일 */}
              <img src={`/api/media/${encodeURIComponent(mediaId)}/outfits/${encodeURIComponent(activeOutfitToast.id)}?width=256`} alt="" />
              <span>
                <small>{formatDuration(activeOutfitToast.timeSec)} 착장 정보</small>
                <strong>
                  {activeOutfitToast.products?.[0]
                    ? [activeOutfitToast.products[0].brand, activeOutfitToast.products[0].product].filter(Boolean).join(" · ")
                    : activeOutfitToast.description || [activeOutfitToast.brand, activeOutfitToast.product].filter(Boolean).join(" · ") || "등록된 무대 착장 보기"}
                </strong>
              </span>
            </button>
            <button type="button" className="player-outfit-toast-close" aria-label="착장 안내 닫기" title="착장 안내 닫기" onClick={() => setDismissedOutfitToast(activeOutfitToast.id)}>
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        {/* 평소에는 상자 없이(display: contents) 틀 안에 그려지고, <video>만 전체 화면일 때만 popover로 열려 그 위에 보인다 */}
        <div className="player-fs-layer" ref={fsLayerRef} popover="manual">
        {fsUi && (
          <>
            <div className={`player-fs-seek${fsControls ? " is-visible" : ""}`} role="group" aria-label="앞뒤로 넘기기">
              <button type="button" className="btn btn-ghost btn-sm track-btn is-previous" onClick={goPrevious} disabled={!previousTarget} aria-label="이전 영상" title="이전 영상 (Shift+P)"><Icon name="skipBack" size={18} /></button>
              {seekButtons}
              <button type="button" className="btn btn-ghost btn-sm track-btn is-next" onClick={goNext} disabled={!hasNextTarget} aria-label="다음 영상" title="다음 영상 (Shift+N)"><Icon name="skipForward" size={18} /></button>
            </div>
            {/* 넘기려다 잘못 누르지 않도록 넘기기 줄과 떨어진 오른쪽 위에 */}
            <button type="button" className={`player-fs-exit${fsControls ? " is-visible" : ""}`} onClick={toggleFullscreen} aria-label="전체 화면 끝내기" title="전체 화면 끝내기 (F)">
              <Icon name="minimize" size={18} />
            </button>
          </>
        )}
        {!inPlace && !docPip && (!mini || fsUi) && lyricsOverlay}
        {activeRecovery && <PlaybackRecovery state={activeRecovery} onRetry={() => void checkPlaybackRecovery(true)} onNext={canSkipNext ? goNext : undefined} />}
        </div>

        {touchDevice && !fsUi && !mini && !docPip && (
          <button type="button" className={`player-fs-enter${touchUi || !playing ? " is-visible" : ""}`} onClick={enterFullscreenByTouch} aria-label="전체 화면" title="전체 화면">
            <Icon name="maximize" size={16} />
          </button>
        )}

        {useLow && !playingAudioCopy && <span className="player-quality-badge">{lowTier}p</span>}
        {playingAudioCopy && (
          // 음성만 듣는 중: 썸네일(음악 파일과 같은 화면) 위에 상태와 돌아가기 버튼
          <div className="audio-only-status" role="group" aria-label="음성만 듣기">
            <span className="audio-only-chip"><Icon name="headphones" size={14} />음성만 듣는 중</span>
            <button type="button" className="audio-only-exit" onClick={() => {
              if (inPlace) setInPlace({ ...inPlace, audio: false });
              changeAudioOnly(false);
            }}><Icon name="play" size={12} />영상 보기</button>
          </div>
        )}

        {resumeNotice && (
          <div className="player-notice" role="status">
            <Icon name="clock" size={15} />
            {formatDuration(resumeFrom)}부터 이어서 재생합니다
            <button type="button" className="player-notice-btn" onClick={restart}>
              <Icon name="rotateCcw" size={14} />
              처음부터
            </button>
          </div>
        )}

        {qualityNotice && !resumeNotice && !activeRecovery && (
          <div className="player-notice" role="status">
            <Icon name="info" size={15} />
            {qualityNotice}
          </div>
        )}

        {countdown !== null && upNext && (
          <div className="player-next-overlay" role="dialog" aria-label="다음 영상 자동 재생">
            <p className="player-next-label">{countdown}초 후 {playMode === "shuffle" ? "랜덤 영상" : "다음 영상"}</p>
            <p className="player-next-title">{upNext.title}</p>
            <div className="player-next-actions">
              <button type="button" className="btn btn-primary" onClick={goNext} autoFocus>
                <Icon name="play" size={15} />
                지금 재생
              </button>
              <button type="button" className="btn btn-secondary" onClick={cancelUpNext}>취소</button>
            </div>
          </div>
        )}
      </div>
      </div>

      {compactPlayer && <>
        {playHeader}
        <div className="local-player-controls" role="group" aria-label="재생">
          <button type="button" className="btn btn-ghost" onClick={goPrevious} disabled={!canSkipPrevious} aria-label="이전 영상" title="이전 영상 (Shift+P)">
            <Icon name="skipBack" size={20} />
          </button>
          <button type="button" className="btn btn-primary" onClick={togglePlay} aria-label={playing ? "일시 정지" : "재생"} title={`${playing ? "일시 정지" : "재생"} (Space / K)`}>
            <Icon name={playing ? "pause" : "play"} size={20} />
          </button>
          <button type="button" className="btn btn-ghost" onClick={goNext} disabled={!canSkipNext} aria-label={playMode === "shuffle" ? "랜덤 영상" : "다음 영상"} title={`${playMode === "shuffle" ? "랜덤 영상" : "다음 영상"} (Shift+N)`}>
            <Icon name="skipForward" size={20} />
          </button>
          {canAudioOnly && (
            <button type="button" className="btn btn-ghost local-player-audio" aria-pressed={audioOnly} onClick={() => changeAudioOnly(!audioOnly)}
              title="음성만 듣기: 화면 대신 썸네일, 소리만 받아 데이터를 아낌">
              <Icon name="headphones" size={17} />
              <span>음성만</span>
            </button>
          )}
          <label className="btn btn-ghost local-player-mode">
            <Icon name={PLAY_MODE_ICONS[playMode]} size={17} />
            <span aria-hidden="true">{PLAY_MODE_SHORT[playMode]}</span>
            <select aria-label="재생 순서" value={playMode} onChange={event => changePlayMode(event.target.value as PlayMode)}>
              {playModeOptions}
            </select>
          </label>
          <button type="button" className="btn btn-ghost" onClick={() => setCompactSettingsOpen(open => !open)}
            aria-label="재생 설정" title="재생 설정" aria-expanded={compactSettingsOpen} aria-controls={`${compactSettingsId} ${compactSettingsId}-seek`}>
            <Icon name="settings" size={20} />
          </button>
        </div>
        <PlaybackTabs mediaId={mediaId} hasLyrics={!!parsedLyrics.text && showLyrics} setSettingsOpen={setCompactSettingsOpen} />
      </>}

      {mini && !inPlace && showLyrics && parsedLyrics.cues.length > 0 && <MiniPlayerLyrics cue={parsedLyrics.cues[lyricIndex]} />}
      {docPip && createPortal(
        <>
          {!inPlace && lyricsOverlay}
          <div className="pip-nav pip-nav-local" role="group" aria-label="재생 목록 이동">
            <button type="button" className="pip-nav-btn is-prev" onClick={goPrevious} disabled={!canSkipPrevious}
              aria-label={miniPreviousLabel} title={miniPreviousLabel}><Icon name="skipBackSolid" size={18} /></button>
            <button type="button" className="pip-nav-btn is-next" onClick={goNext} disabled={!canSkipNext}
              aria-label={canSkipNext ? miniNextLabel : "다음 곡 재생"} title={canSkipNext ? miniNextLabel : "다음 곡 재생"}><Icon name="skipForwardSolid" size={18} /></button>
          </div>
        </>,
        docPip.layer,
      )}

      {mini && <div className="mini-player-controls" aria-label="재생 중인 영상">
        <button type="button" ref={miniTitleRef} className="mini-player-title" onClick={() => void returnToVideo()} title="재생 화면으로 돌아가기">
          <span className="sr-only">재생 화면으로 돌아가기 · </span>
          <span className="mini-player-title-text">{inPlace?.title ?? title}</span>
          <Icon name="maximize" size={20} />
          <span className="mini-restore-label">확대</span>
        </button>
        <button type="button" className="icon-btn" onClick={goPrevious} disabled={!canSkipPrevious} aria-label={miniPreviousLabel} title={miniPreviousLabel}><Icon name="skipBackSolid" size={18} /></button>
        <button type="button" className="icon-btn mini-player-play" onClick={togglePlay} disabled={pauseForShorts} aria-label={playing ? "일시정지" : "재생"} title={pauseForShorts ? "쇼츠를 보는 동안 일시정지" : playing ? "일시정지" : "재생"}><Icon name={playing ? "pauseSolid" : "play"} size={18} /></button>
        <button type="button" className="icon-btn" onClick={goNext} disabled={!canSkipNext} aria-label={miniNextLabel} title={miniNextLabel}><Icon name="skipForwardSolid" size={18} /></button>
        <button type="button" className="icon-btn" onClick={() => { closingRef.current = true; saveProgress(true); onCloseMini?.(); }} aria-label="재생 종료" title="재생을 끝내고 닫기"><Icon name="x" size={18} /></button>
        {sleepTimer && <SleepTimerControl session={sleepTimer} mini />}
      </div>}

      {!compactPlayer && !mini && playHeader}

      <div className="player-seek-row" role="group" aria-label="앞뒤로 넘기기"
        id={compactPlayer ? `${compactSettingsId}-seek` : undefined} hidden={compactPlayer && !compactSettingsOpen}>
        {seekButtons}
      </div>

      <div className="player-toolbar" id={compactPlayer ? compactSettingsId : undefined} hidden={compactPlayer && !compactSettingsOpen}>
        <div className="player-toolbar-row" role="group" aria-label="재생">
          <span className="player-toolbar-label">{compactPlayer ? "재생 설정" : "재생"}</span>
          <div className="player-toolbar-actions">
            {compactPlayer && header && <FocusModeButton close={() => setCompactSettingsOpen(false)} />}
            {!mini && sleepTimer && <SleepTimerControl session={sleepTimer} />}
            {!compactPlayer && <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={goPrevious} disabled={!previousTarget}
                title="이전 영상 (Shift+P)">
                <Icon name="skipBack" size={15} />이전
              </button>
              <button type="button" className="btn btn-primary btn-sm player-play-action" onClick={togglePlay} title={`${playing ? "일시 정지" : "재생"} (Space / K)`}>
                <Icon name={playing ? "pause" : "play"} size={15} />{playing ? "일시 정지" : "재생"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={goNext} disabled={!hasNextTarget}
                title={`${playMode === "shuffle" ? "랜덤 영상" : "다음 영상"} (Shift+N)`}>
                <Icon name="skipForward" size={15} />{playMode === "shuffle" ? "랜덤" : "다음"}
              </button>
            </>}
            {shareScene && !inPlace && <ShareSceneButton mediaId={mediaId} {...shareScene} videoOnlyLink={isLocalVideo} getTime={() => videoRef.current?.currentTime ?? 0} />}
            {!mini && !inPlace && isLocalVideo && <FourCutExporter key={currentId} mediaId={mediaId} videoRef={videoRef} title={title ?? ""} artist={outfitArtist} />}
            <label className="player-control">
              <span className="sr-only">재생 속도</span>
              <select className="input-field player-select" value={speed} onChange={e => changeSpeed(Number(e.target.value))} title="재생 속도 (< / >)">
                {SPEEDS.map(s => <option key={s} value={s}>{s === 1 ? "보통 속도" : `${s}x`}</option>)}
              </select>
            </label>
            {!compactPlayer && <label className="player-control">
              <span className="sr-only">재생 순서</span>
              <select className="input-field player-select" value={playMode} onChange={e => changePlayMode(e.target.value as PlayMode)} title="영상이 끝난 뒤: 멈춤 · 순차 · 반복 · 랜덤">
                {playModeOptions}
              </select>
            </label>}
          </div>
        </div>
        <div className="player-toolbar-row" role="group" aria-label="자막 및 화면">
          <span className="player-toolbar-label">자막·화면</span>
          <div className="player-toolbar-actions">
            {parsedLyrics.text && <button type="button" className="btn btn-ghost btn-sm" aria-expanded={showLyrics} aria-controls="player-lyrics" onClick={() => setShowLyrics(v => !v)}><Icon name="captions" size={16} />가사 {showLyrics ? "켬" : "끔"}</button>}
            {/* 음악 파일 등 720p·480p 사본을 하나도 만들 수 없으면 원본만 있으므로 숨긴다 */}
            {quality !== null && (effectiveLowStatus !== "unavailable" || low480 !== "unavailable") && (
              <label className="player-control">
                <span className="sr-only">화질</span>
                <select className="input-field player-select" value={quality} onChange={e => changeQuality(e.target.value as QualityPref)} title="화질 (자동: 밖에서 보거나 끊기면 720p, 그래도 끊기면 480p)">
                  <option value="auto">자동 ({lowTier ? `${lowTier}p` : "원본"})</option>
                  <option value="original">원본{originalQuality ? ` (${originalQuality})` : ""}</option>
                  {(effectiveLowStatus !== "unavailable" || quality === "720p") && (
                    <option value="720p" disabled={effectiveLowStatus !== "ready"}>
                      {effectiveLowStatus === "ready" ? "720p" : effectiveLowStatus === "pending" ? "720p 준비 중" : "720p (원본으로 재생)"}
                    </option>
                  )}
                  {/* 480p는 고르면 그때 만든다 */}
                  {/* 다른 영상에서 480p를 골라 두었는데 이 영상은 만들 수 없으면 흐리게 남겨 선택값이 비지 않게 한다 */}
                  {(low480 !== "unavailable" || quality === "480p") && <option value="480p" disabled={low480 === "unavailable"}>{low480 === "ready" ? "480p · 데이터 절약" : low480 === "pending" ? "480p 만드는 중" : low480 === "idle" ? "480p · 고르면 만들기" : "480p (이 영상은 없음)"}</option>}
                </select>
              </label>
            )}
            {!compactPlayer && canAudioOnly && (
              <button type="button" className="btn btn-ghost btn-sm" aria-pressed={audioOnly} onClick={() => changeAudioOnly(!audioOnly)}
                title="음성만 듣기: 화면 대신 썸네일, 소리만 받아 데이터를 아낌">
                <Icon name="headphones" size={16} />음성만 듣기
              </button>
            )}
            {captionOptions.length > 0 && (
              <label className="player-control">
                <span className="sr-only">자막</span>
                <select className="input-field player-select" value={captionLang} data-active={captionLang ? true : undefined} onChange={e => changeCaption(e.target.value)} title="자막 (C: 켜기·끄기)">
                  <option value="">자막 끔</option>
                  {captionOptions.map(option => <option key={option.lang} value={option.lang}>{option.label}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={toggleFullscreen} title="전체 화면 (F)"><Icon name="square" size={16} />전체 화면</button>
            <button type="button" className="btn btn-ghost btn-sm" aria-pressed={theater} onClick={toggleTheater} title="극장 모드 (T)"><Icon name="theater" size={16} />극장 모드</button>
            <AmbientLevelSelect level={ambientLevel} />
            {pipSupported && <button type="button" className="btn btn-ghost btn-sm" onClick={togglePip} title="화면 속 화면 (I)"><Icon name="pictureInPicture" size={16} />화면 속 화면</button>}
            <button type="button" className="btn btn-ghost btn-sm hide-mobile" aria-expanded={showHelp} onClick={() => setShowHelp(v => !v)}>
              <Icon name="keyboard" size={16} />
              단축키
            </button>
            {!showHelp && <ShortcutList items={SHORTCUTS} tooltip />}
          </div>
        </div>
        {(captionLang || canImportSubtitle || showAutoSubtitleControls || canExportSubtitle) && (
          <details className="player-subtitle-tools">
            <summary className="btn btn-ghost btn-sm">
              <Icon name="captions" size={16} />자막 관리<Icon name="chevronDown" size={14} />
            </summary>
            <div className="player-toolbar-actions">
              {captionLang && (
                <label className="player-control">
                  <span className="sr-only">자막 배경</span>
                  <select className="input-field player-select" value={captionBg} onChange={e => changeCaptionBg(e.target.value as CaptionBg)} title="자막 뒤 검은 배경의 진하기 (연하게·없음이면 화면을 덜 가림)">
                    {(Object.keys(CAPTION_BGS) as CaptionBg[]).map(value => <option key={value} value={value}>{CAPTION_BGS[value]}</option>)}
                  </select>
                </label>
              )}
              {canImportSubtitle && <>
                <input ref={subtitleFileRef} type="file" accept=".srt,.vtt" hidden onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void importSubtitle(file);
                  event.target.value = "";
                }} />
                <button type="button" className="btn btn-ghost btn-sm" disabled={importingSubtitle} onClick={() => subtitleFileRef.current?.click()} title="SRT 또는 VTT 자막 파일을 이 영상에 추가합니다">
                  <Icon name="captions" size={16} />{importingSubtitle ? "자막 불러오는 중" : "자막 불러오기"}
                </button>
              </>}
              {showAutoSubtitleControls && <label className="player-control">
                <span className="sr-only">번역할 영상의 원문 언어</span>
                <select className="input-field player-select player-source-language" value={subtitleSourceLanguage} disabled={auto.active} onChange={e => setSubtitleSourceLanguage(e.target.value as SubtitleSourceLanguage)} title="자동 감지가 틀렸다면 원문 언어를 직접 선택하세요">
                  <option value="auto">원문 언어 자동</option>
                  <option value="ja">원문 일본어</option>
                  <option value="en">원문 영어</option>
                  <option value="zh">원문 중국어</option>
                </select>
              </label>}
              {showAutoSubtitleControls && (auto.active ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void auto.stop()} disabled={auto.cancelling} title="번역 자막 만들기를 멈춥니다. 다시 누르면 이어서 만듭니다">
                  <Icon name="captions" size={16} />
                  {auto.cancelling ? "멈추는 중" : <>{auto.status === "queued" ? "작업 대기 중" : auto.stage === "waiting-transcription" ? "받아쓰기 대기 중" : auto.stage === "transcribing" ? `받아쓰기 중 ${Math.round(auto.progress * 100)}%` : auto.stage === "waiting-translation" ? "번역 대기 중" : "한국어 번역 중"} · 멈춤</>}
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void startAutoSubtitles()} title="영어·일본어·중국어 소리를 받아써 한국어 자막을 만듭니다 (지금 보는 위치부터)">
                  <Icon name="captions" size={16} />
                  {auto.status === "done" && auto.language === "ko" ? "자막 다시 만들기" : auto.status === "done" ? `번역 안 된 ${auto.untranslated}줄 다시 번역` : auto.status === "paused" ? "번역 이어서 만들기" : "번역 자막 만들기"}
                </button>
              ))}
              {canExportSubtitle && <a className="btn btn-ghost btn-sm" href={`/api/media/${encodeURIComponent(mediaId)}/auto-subtitles/export`} title="현재까지 만든 번역 자막을 SRT 파일로 저장합니다. 번역에 실패한 줄은 원문으로 포함될 수 있습니다.">
                <Icon name="download" size={16} />번역 자막 저장 (SRT)
              </a>}
            </div>
          </details>
        )}
      </div>
      {subtitleImportNotice && <p className="player-auto-notice" role="status">{subtitleImportNotice}</p>}
      {auto.notice && <p className="player-auto-notice" role="status">{auto.notice}</p>}
      {auto.active && <p className="player-auto-notice" role="status">{auto.summary}</p>}
      {auto.ranges && <details className="player-auto-notice"><summary>받아쓰기 완료 구간</summary><p>{auto.ranges}</p></details>}
      {compactPlayer ? (
        <div data-play-panel="scenes" className="local-player-scenes">
          {sceneOverview}
          {sceneExtras}
        </div>
      ) : <>
        {sceneOverview}
        {sceneExtras}
      </>}

      {showHelp && <ShortcutList items={SHORTCUTS} />}
    </div>
  );
}
