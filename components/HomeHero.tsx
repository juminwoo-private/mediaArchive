"use client";

import Link from "next/link";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import PreviewVideo from "@/components/PreviewVideo";
import StickerTags from "@/components/StickerTags";
import { useToast } from "@/components/Toast";
import { getThumbnailSrc } from "@/lib/media-url";
import { formatMediaDate, formatDuration, formatStampDate } from "@/lib/format-media";
import { featuredCaption, featuredMusic, featuredTitleParts } from "@/lib/featured-caption";
import { frameHue } from "@/lib/frame-hue";
import { HOVER_PREVIEW_OK, MOTION_OK, useMediaQuery } from "@/lib/use-media-query";
import { matchesSceneLabel, parseSceneTime, scenePreviewPoints } from "@/lib/highlight";
import type { StageOption } from "@/lib/stage-preview";

interface HomeHeroProps {
  initiallyOpen?: boolean;
  initialComparison?: { stageId?: string; start?: number };
  stages?: { media: HomeHeroProps["media"]; scenes: StageOption["scenes"] }[];
  reason?: string | null;
  period?: string | null;
  media: {
    id: string;
    title: string;
    recordedAt?: Date | string | null;
    memo?: string | null;
    thumbnailPath?: string | null;
    width?: number | null;
    height?: number | null;
    durationSec?: number | null;
    markers?: { label: string; startSec: number }[];
    viewCount: number;
    isFavorite?: boolean;
    isExternal?: boolean;
    person?: { id?: string; name: string } | null;
    tags?: { tagId: string; tag: { name: string } }[];
  };
}

// 배너에 보여줄 태그 스티커 수
const HERO_TAGS = 1;

type SceneSequence = { starts: number[]; index: number; paused: boolean };

function SceneLinkCopy({ href, label = "장면 링크 복사" }: { href: string; label?: string }) {
  const toast = useToast();
  const [manualUrl, setManualUrl] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (manualUrl) {
      input.current?.focus();
      input.current?.select();
    }
  }, [manualUrl]);

  if (manualUrl) return <input ref={input} type="text" readOnly value={manualUrl}
    className="input-field" aria-label="직접 복사할 장면 링크" onFocus={event => event.currentTarget.select()} />;

  return <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
    const url = new URL(href, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      toast("링크를 복사했습니다.", "success");
    } catch {
      setManualUrl(url);
      toast("선택된 장면 링크를 직접 복사해 주세요.", "info");
    }
  }}>{label}</button>;
}

/** 홈 맨 위 "오늘의 한 장" — 살짝 기운 큰 포토카드 위로 소리 없는 미리보기가 흐른다 */
export default function HomeHero({ media: original, reason, period, stages = [], initiallyOpen = false, initialComparison }: HomeHeroProps) {
  const toast = useToast();
  const [stageIndex, setStageIndex] = useState(() => stages.findIndex(option => option.media.id === initialComparison?.stageId) + 1);
  const [stageChanged, setStageChanged] = useState(false);
  const stage = stages[stageIndex - 1];
  const media = stage?.media ?? original;
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
  const autoplayPreview = useMediaQuery(MOTION_OK);
  const [previewBlocked, setPreviewBlocked] = useState(false);
  const [scenePickerOpen, setScenePickerOpen] = useState(initiallyOpen || initialComparison?.start !== undefined);
  const [sceneStart, setSceneStart] = useState<number | null>(null);
  const [sceneToken, setSceneToken] = useState(0);
  const [sceneError, setSceneError] = useState(false);
  const [sceneSequence, setSceneSequence] = useState<SceneSequence | null>(null);
  const sequencePlaying = sceneSequence !== null;
  const hoverPoints = useMemo(() => scenePreviewPoints(original.durationSec), [original.durationSec]);
  const compactPoints = useMemo(() => scenePreviewPoints(original.durationSec, original.markers), [original.durationSec, original.markers]);
  const allPoints = useMemo(() => scenePreviewPoints(original.durationSec, original.markers, Infinity), [original.durationSec, original.markers]);
  const [allScenesOpen, setAllScenesOpen] = useState(() => initialComparison?.start !== undefined
    && !compactPoints.some(point => point.start === initialComparison.start));
  const [sceneQuery, setSceneQuery] = useState("");
  const needle = sceneQuery.trim();
  const searchTime = parseSceneTime(needle);
  const scenePoints = allScenesOpen ? allPoints.filter(point => searchTime === null
    ? matchesSceneLabel(point.label, needle)
    : Math.floor(stage?.scenes[point.start]?.start ?? point.start) === searchTime) : compactPoints;
  const savedMatches = (allScenesOpen ? scenePoints : allPoints).filter(point => point.saved);
  const transportPoints = savedMatches.length ? savedMatches : scenePoints;
  const [lastScene, setLastScene] = useState<number | null>(initialComparison?.start ?? null);
  const selectedSavedIndex = savedMatches.findIndex(point => point.start === lastScene);
  const mapped = sceneStart === null ? undefined : stage?.scenes[sceneStart];
  const selectedStageScene = lastScene === null ? undefined : stage?.scenes[lastScene];
  const selectedTime = selectedStageScene?.start ?? lastScene;
  const sceneHref = selectedTime === null ? null : `/play/${media.id}?t=${selectedTime}`;
  const comparisonHref = stages.length && lastScene !== null
    ? `/?${new URLSearchParams({ stage: original.id, scene: String(lastScene), ...(stage && { compare: stage.media.id }) })}#today-pick`
    : null;
  const sleeveRef = useRef<HTMLAnchorElement>(null);
  const sceneButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const sceneList = useRef<HTMLDivElement>(null);
  const sceneToggle = useRef<HTMLButtonElement>(null);
  const sequenceToggle = useRef<HTMLButtonElement>(null);
  const pauseSequenceButton = useRef<HTMLButtonElement>(null);
  const previousSceneButton = useRef<HTMLButtonElement>(null);
  const nextSceneButton = useRef<HTMLButtonElement>(null);
  const handleSceneError = useCallback(() => {
    if (document.activeElement === pauseSequenceButton.current) {
      sequenceToggle.current?.focus({ preventScroll: true });
    }
    setSceneStart(null);
    setSceneError(true);
  }, []);
  function closeScenePicker() {
    setSceneSequence(null);
    setAllScenesOpen(false);
    setSceneQuery("");
    setScenePickerOpen(false);
    setSceneStart(null);
    setLastScene(null);
    setStageIndex(0);
    setStageChanged(false);
    setSceneError(false);
    sceneToggle.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!scenePickerOpen) return;
    const first = sceneButtons.current.find(button => button?.getAttribute("aria-pressed") === "true") ?? sceneButtons.current[0];
    const focused = document.activeElement;
    if (focused === document.body || first?.closest(".home-hero")?.contains(focused)) {
      first?.focus({ preventScroll: true });
    }
  }, [scenePickerOpen]);
  useEffect(() => {
    if (lastScene === null) return;
    const list = sceneList.current;
    const selected = list?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!list || !selected) return;
    const viewport = list.getBoundingClientRect();
    const choice = selected.getBoundingClientRect();
    if (choice.left < viewport.left || choice.right > viewport.right) {
      list.scrollLeft += (choice.left + choice.right - viewport.left - viewport.right) / 2;
    }
    if (choice.top < viewport.top || choice.bottom > viewport.bottom) {
      list.scrollTop += (choice.top + choice.bottom - viewport.top - viewport.bottom) / 2;
    }
  }, [allScenesOpen, lastScene, needle]);
  const sceneMoreRef = useRef<HTMLDetailsElement>(null);
  const [sceneMoreOpen, setSceneMoreOpen] = useState(false);
  useEffect(() => {
    if (!sceneMoreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (sceneMoreRef.current && !sceneMoreRef.current.contains(event.target as Node)) {
        sceneMoreRef.current.open = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && sceneMoreRef.current?.open) {
        event.stopPropagation();
        sceneMoreRef.current.open = false;
        sceneMoreRef.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sceneMoreOpen]);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const suppressTap = useRef(false);
  const swipeEnabled = scenePickerOpen && scenePoints.length > 1;
  function playScene(start: number, sequence: SceneSequence | null = null) {
    setSceneSequence(sequence);
    setSceneError(false);
    setSceneStart(start);
    setLastScene(start);
    setSceneToken(token => token + 1);
  }
  function startSceneSequence(index: number) {
    const starts = transportPoints.map(point => point.start);
    playScene(starts[index], { starts, index, paused: false });
  }
  function stopSceneSequence() {
    setSceneSequence(null);
    setSceneStart(null);
  }
  function moveSequence(step: -1 | 1) {
    if (!sceneSequence) return false;
    const index = sceneSequence.index + step;
    const start = sceneSequence.starts[index];
    if (start === undefined) return false;
    const disappearingButton = index === 0 ? previousSceneButton.current
      : index === sceneSequence.starts.length - 1 ? nextSceneButton.current : null;
    if (disappearingButton && document.activeElement === disappearingButton) {
      sequenceToggle.current?.focus({ preventScroll: true });
    }
    playScene(start, { ...sceneSequence, index });
    return true;
  }
  function finishScene() {
    if (moveSequence(1)) return;
    if (document.activeElement === pauseSequenceButton.current) {
      sequenceToggle.current?.focus({ preventScroll: true });
    }
    stopSceneSequence();
  }
  function updateSceneQuery(value: string) {
    if (sequencePlaying) stopSceneSequence();
    setSceneQuery(value);
  }
  useEffect(() => {
    const sleeve = sleeveRef.current;
    if (!sleeve || !canPreview) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    let zone = -1;
    let hoverTimer: number | undefined;

    const update = () => {
      frame = 0;
      // Measure the stationary sleeve so the photo's rotation doesn't move its own target.
      const bounds = sleeve.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const fraction = (value: number) => Math.max(0, Math.min(1, value));
      const across = fraction((x - bounds.left) / bounds.width);
      const down = fraction((y - bounds.top) / bounds.height);
      if (!media.isExternal && scenePickerOpen && hoverPoints.length && !sequencePlaying) {
        const nextZone = Math.min(hoverPoints.length - 1, Math.floor(across * hoverPoints.length));
        if (nextZone !== zone) {
          zone = nextZone;
          window.clearTimeout(hoverTimer);
          hoverTimer = window.setTimeout(() => playScene(hoverPoints[nextZone].start), 160);
        }
      }
      sleeve.style.setProperty("--tilt-y", `${(across - 0.5) * 12}deg`);
      sleeve.style.setProperty("--tilt-x", `${(0.5 - down) * 9}deg`);
      sleeve.style.setProperty("--foil-x", `${(1 - across) * 100}%`);
      sleeve.setAttribute("data-tracking", "");
    };
    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || event.buttons) return;
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = requestAnimationFrame(update);
    }
    const reset = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(hoverTimer);
      zone = -1;
      frame = 0;
      sleeve.removeAttribute("data-tracking");
    };
    sleeve.addEventListener("pointermove", move);
    sleeve.addEventListener("pointerleave", reset);
    sleeve.addEventListener("pointercancel", reset);
    return () => {
      reset();
      sleeve.removeEventListener("pointermove", move);
      sleeve.removeEventListener("pointerleave", reset);
      sleeve.removeEventListener("pointercancel", reset);
    };
  }, [canPreview, scenePickerOpen, hoverPoints, media.id, media.isExternal, sequencePlaying]);
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  // Reserve the sleeve before the thumbnail loads. Keep portrait and ultrawide media compact.
  const { width, height } = media;
  const sleeveRatio = width && height && width > 0 && height > 0
    ? Math.min(2, Math.max(4 / 3, width / height)) : undefined;
  const duration = formatDuration(media.durationSec);
  const tags = (media.tags ?? []).map(mt => mt.tag.name);
  const music = featuredMusic(media.title, media.memo);
  const titleParts = featuredTitleParts(music.song || media.title);
  const recordedDate = formatMediaDate(media.recordedAt);
  const photoCaption = [music.stage, recordedDate && `촬영 ${recordedDate}`].filter(Boolean).join(" · ");
  const stageChoices = [original, ...stages.map(option => option.media)].map((item, index) => ({
    id: item.id,
    label: featuredCaption(item.title, item.memo).stage || item.title,
    title: item.title,
    artist: item.person?.name,
    thumb: getThumbnailSrc(item.id, item.thumbnailPath),
    start: lastScene === null ? null : stages[index - 1]?.scenes[lastScene]?.start ?? lastScene,
  }));
  function switchStage(index: number) {
    if (index === stageIndex) return;
    setStageIndex(index);
    setStageChanged(true);
    playScene(lastScene ?? scenePoints[0]?.start ?? compactPoints[0].start);
  }

  return (
    <section className="home-hero" data-record={music.song && thumb ? true : undefined} aria-labelledby="home-hero-title" onKeyDown={event => {
      const element = event.target;
      if (!scenePickerOpen || !(element instanceof HTMLElement)) return;
      if (!element.closest(".home-hero-scene-picker, .home-hero-scene-toggle") || element.closest("select, input, textarea, [contenteditable=true]")) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (sceneMoreRef.current?.open) {
          sceneMoreRef.current.open = false;
          sceneMoreRef.current.querySelector("summary")?.focus();
          return;
        }
        closeScenePicker();
        return;
      }
      if (!scenePoints.length || element.closest(".home-hero-stage-options")) return;
      const focused = sceneButtons.current.findIndex(button => button === element);
      const index = focused >= 0 ? focused : Math.max(0, scenePoints.findIndex(point => point.start === lastScene));
      const count = scenePoints.length;
      let target: number;
      switch (event.key) {
        case "ArrowLeft": target = (index + count - 1) % count; break;
        case "ArrowRight": target = (index + 1) % count; break;
        case "Home": target = 0; break;
        case "End": target = count - 1; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      sceneButtons.current[target]?.focus();
      playScene(scenePoints[target].start);
    }}>
      <div className="home-hero-body">
        <span className="home-hero-eyebrow">
          <span className="home-hero-stamp-star" aria-hidden="true">✦</span>
          오늘의 한 장
        </span>
        <div className="home-hero-heading">
          <h2 className="home-hero-title" id="home-hero-title" title={media.title} data-short={Array.from(titleParts.title).length <= 18 || undefined}>
            <span className="home-hero-title-mark">{titleParts.title}</span>
          </h2>
          {titleParts.credit && <p className="home-hero-credit">{titleParts.credit}</p>}
        </div>
        {media.person && (media.person.id
          ? <Link className="home-hero-person hero-artist-albums" prefetch={false}
              href={`/persons/${encodeURIComponent(media.person.id)}?albums=1#artist-albums`}>
              <Icon name="disc" size={16} /><span>{media.person.name} 앨범 보기</span>
            </Link>
          : <span className="home-hero-person">{media.person.name}</span>)}
        {photoCaption && <span className="sr-only">{photoCaption}</span>}
        <div className="home-hero-actions">
          <Link href={`/play/${media.id}`} className="btn btn-primary btn-lg">
            <Icon name="play" size={16} />
            지금 보기
          </Link>
          <FavoriteButton key={media.id} mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} />
          {previewBlocked && autoplayPreview && !scenePickerOpen && (
            <button type="button" className="btn btn-secondary btn-lg home-preview-retry" onClick={() => {
              const video = sleeveRef.current?.querySelector("video");
              if (video) void video.play().catch(() => toast("미리보기를 시작할 수 없습니다. ‘지금 보기’에서 재생해 주세요.", "error"));
            }} aria-label="미리보기 재생" title="미리보기 재생"><Icon name="play" size={16} /><span>미리보기 재생</span></button>
          )}
          {!media.isExternal && compactPoints.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-lg home-hero-scene-toggle"
              ref={sceneToggle}
              aria-expanded={scenePickerOpen}
              aria-controls="home-hero-scene-picker"
              onClick={() => {
                if (scenePickerOpen) closeScenePicker();
                else setScenePickerOpen(true);
              }}
            >
              <Icon name={scenePickerOpen ? "chevronUp" : "film"} size={16} />
              <span>장면 미리보기</span>
            </button>
          )}
        </div>
        {(duration || tags.length > 0) && (
          <div className="home-hero-meta">
            {duration && <span>{duration}</span>}
            <StickerTags names={tags} max={HERO_TAGS} />
          </div>
        )}
        {reason && !stage && <p className="home-hero-reason">{period && <strong>{period} · </strong>}{reason}</p>}

      </div>
      <Link ref={sleeveRef} href={sceneHref ?? `/play/${media.id}`} prefetch={false} className="home-hero-sleeve" tabIndex={-1} aria-hidden="true"
        data-swipe={swipeEnabled || undefined}
        onPointerDown={() => { suppressTap.current = false; }}
        onTouchStart={event => {
          const first = event.touches[0];
          touchOrigin.current = swipeEnabled && event.touches.length === 1 ? { x: first.clientX, y: first.clientY } : null;
        }}
        onTouchCancel={() => { touchOrigin.current = null; }}
        onTouchEnd={event => {
          const origin = touchOrigin.current;
          touchOrigin.current = null;
          const end = event.changedTouches[0];
          if (!swipeEnabled || !origin || !end || event.touches.length) return;
          const dx = end.clientX - origin.x;
          const dy = end.clientY - origin.y;
          if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          suppressTap.current = true;
          const index = scenePoints.findIndex(point => point.start === lastScene);
          const step = dx < 0 ? 1 : -1;
          const next = index < 0
            ? (dx < 0 ? 0 : scenePoints.length - 1)
            : (index + step + scenePoints.length) % scenePoints.length;
          playScene(scenePoints[next].start);
        }}
        onClick={event => {
          if (suppressTap.current && event.detail > 0) event.preventDefault();
          suppressTap.current = false;
        }}>
        <span className="home-hero-card">
          <span className="home-hero-favorite-stamp" aria-hidden="true"><Icon name="heart" size={17} fill="currentColor" /></span>
          <span className="home-hero-media" style={{ aspectRatio: sleeveRatio }}>
            {duration && sceneStart === null && <span className="home-mobile-duration">{duration}</span>}
            {thumb && <ResponsiveThumbnail key={`photo-${media.id}`} src={thumb} alt="" priority fetchPriority="high" sizes="(max-width: 768px) 100vw, 560px" className="home-hero-img"
              onLoad={event => {
                if (stageChanged) event.currentTarget.dataset.stageTransition = "true";
                const hue = frameHue(event.currentTarget);
                const hero = event.currentTarget.closest<HTMLElement>(".home-hero");
                if (hue !== null) hero?.style.setProperty("--sleeve-color", `hsl(${hue} 64% 60%)`);
                else hero?.style.removeProperty("--sleeve-color");
              }} />}
            {!media.isExternal && (sceneStart !== null ? (
              <PreviewVideo
                key={`scene-${media.id}-${sceneStart}-${sceneToken}`}
                mediaId={media.id}
                durationSec={media.durationSec}
                sceneStartSec={mapped?.start ?? sceneStart}
                scenePaused={sceneSequence?.paused}
                sceneLabel={allPoints.find(point => point.start === sceneStart)?.label}
                onSceneEnd={finishScene}
                onSceneError={handleSceneError}
              />
            ) : autoplayPreview && !scenePickerOpen ? <PreviewVideo key={`preview-${media.id}`} mediaId={media.id} durationSec={media.durationSec} onPlaybackBlocked={setPreviewBlocked} /> : null)}
            {sceneStart !== null && <span className="home-hero-preview-badge">
              <span>{formatDuration(mapped?.start ?? sceneStart)}</span>
              <span>{allPoints.find(point => point.start === sceneStart)?.label ?? "장면 미리보기"}</span>
            </span>}
          </span>
          {photoCaption && (
            <span className="home-hero-card-caption">
              {music.stage && <span className="home-hero-caption-stage" title={music.stage}>{music.stage}</span>}
              {recordedDate && (
                <span className="home-hero-caption-date">
                  <span className="home-desktop-date">촬영 {recordedDate}</span>
                  <span className="home-mobile-date">{formatStampDate(media.recordedAt, "full")}</span>
                </span>
              )}
            </span>
          )}
        </span>
      </Link>
        {scenePickerOpen && compactPoints.length > 0 && (
          <div className="home-hero-scene-picker" id="home-hero-scene-picker" aria-label="미리 볼 시점" aria-describedby="home-hero-scene-help">
            <span className="sr-only" id="home-hero-scene-help">5초 미리보기. 사진을 좌우로 밀거나 방향키로 장면을 바꿀 수 있습니다.</span>
            {stages.length > 0 && (
              <div className="home-hero-stage-row">
                <span className="sr-only" id="home-hero-stage-label">비교할 무대</span>
                <div className="home-hero-stage-options" role="group" aria-labelledby="home-hero-stage-label">
                  {stageChoices.map((choice, index) => (
                    <button key={choice.id} type="button" className="home-hero-stage-option"
                      title={choice.title} aria-pressed={index === stageIndex} onClick={() => switchStage(index)}>
                      <span className="home-hero-stage-cover">
                        {choice.thumb
                          ? <ResponsiveThumbnail src={choice.thumb} alt="" sizes="48px" />
                          : <Icon name="film" size={23} />}
                        {index === stageIndex && <span className="home-hero-stage-check"><Icon name="check" size={15} /></span>}
                        {choice.start !== null && <span className="home-hero-stage-time">{formatDuration(choice.start)}</span>}
                      </span>
                      <span className="home-hero-stage-caption">
                        {choice.artist && <span className="home-hero-stage-artist">{choice.artist}</span>}
                        <span className="home-hero-stage-name">{choice.label}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <span role="status" className="sr-only">
                  <span className="sr-only">선택한 무대 {music.stage || media.title}</span>
                  {selectedStageScene && ({
                    lyrics: "가사 기준",
                    marker: "구간 표시 기준",
                    anchors: "앞뒤 가사·구간 기준 추정",
                    relative: "영상 길이 기준 추정",
                  }[selectedStageScene.basis])}
                </span>
              </div>
            )}
            <button type="button" className="btn btn-secondary home-hero-search-toggle"
              aria-label={allScenesOpen ? "전체 구간 검색 닫기" : "전체 구간 검색"}
              title="전체 구간 검색" aria-expanded={allScenesOpen} aria-controls="home-hero-scene-search"
              onClick={() => { stopSceneSequence(); setAllScenesOpen(open => !open); setSceneQuery(""); }}>
              <Icon name={allScenesOpen ? "x" : "search"} size={18} />
            </button>
            {allScenesOpen && <input id="home-hero-scene-search" type="search" autoFocus className="input-field home-hero-scene-search" aria-label="곡명, 구간 이름 또는 시작 시각 검색"
              placeholder="곡명·초성·시각 검색 (예: 6:18)" value={sceneQuery} aria-controls="home-scene-options"
              onChange={event => updateSceneQuery(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (event.key === "Enter" && scenePoints.length) {
                  event.preventDefault();
                  sceneButtons.current[0]?.focus();
                  playScene(scenePoints[0].start);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  if (sceneQuery) updateSceneQuery("");
                  else closeScenePicker();
                }
              }} />}
            {allScenesOpen && needle && <span role="status" className="home-hero-scene-label">
              {scenePoints.length ? `검색된 구간 ${scenePoints.length}개` : "일치하는 구간이 없습니다."}
            </span>}
            <div className="home-hero-scene-options" id="home-scene-options">
              <div className="home-hero-scene-transport" role="group" aria-label="미리보기 재생 제어">
                <button ref={sequenceToggle} type="button" className="btn btn-secondary home-hero-icon-control"
                  disabled={transportPoints.length < 2} aria-pressed={sequencePlaying}
                  aria-label={sequencePlaying ? "연속 미리보기 중지" : "연속 미리보기"}
                  title={sequencePlaying ? "연속 미리보기 중지" : "연속 미리보기"}
                  onClick={() => sequencePlaying ? stopSceneSequence() : startSceneSequence(0)}>
                  <Icon name={sequencePlaying ? "square" : "listVideo"} size={17} />
                </button>
                <button ref={pauseSequenceButton} type="button" className="btn btn-secondary home-hero-icon-control"
                  disabled={!sceneSequence || sceneError} aria-pressed={sceneSequence?.paused ?? false}
                  aria-label={sceneSequence?.paused ? "계속 보기" : "일시 정지"}
                  title={sceneSequence?.paused ? "계속 보기" : "일시 정지"}
                  onClick={() => setSceneSequence(current => current && { ...current, paused: !current.paused })}>
                  <Icon name={sceneSequence?.paused ? "play" : "pause"} size={17} />
                </button>
                <button type="button" className="btn btn-secondary home-hero-icon-control"
                  aria-label="랜덤 구간" title="랜덤 구간" disabled={!transportPoints.length} onClick={() => {
                    const pool = transportPoints.length > 1 ? transportPoints.filter(point => point.start !== lastScene) : transportPoints;
                    const choice = pool[Math.floor(Math.random() * pool.length)];
                    if (choice) playScene(choice.start);
                  }}><Icon name="refresh" size={17} /></button>
                <span role="status" className="sr-only">{sceneSequence && `${sceneSequence.index + 1} / ${sceneSequence.starts.length} 구간`}</span>
              </div>
              <div className="home-hero-scene-list" data-expanded={allScenesOpen || undefined} ref={sceneList}>
                {scenePoints.map((point, index) => (
                  <button
                    key={`${point.label}-${point.start}`}
                    ref={button => { sceneButtons.current[index] = button; }}
                    type="button"
                    className="btn home-hero-scene-choice"
                    aria-pressed={lastScene === point.start}
                    aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"
                    onClick={() => playScene(point.start)}
                  >
                    <span className="home-hero-scene-choice-label">
                      <Icon name={lastScene === point.start ? "check" : "play"} size={13} />
                      <span>{point.label}</span>
                    </span>{" "}
                    <span className="home-hero-scene-time">{formatDuration(stage?.scenes[point.start]?.start ?? point.start)}</span>
                  </button>
                ))}
              </div>
              {sceneHref && <details ref={sceneMoreRef} className="home-hero-scene-more" onToggle={e => setSceneMoreOpen(e.currentTarget.open)}><summary>장면 더 보기</summary><div className="home-hero-scene-chips home-hero-scene-footer">
                <Link href={sceneHref} prefetch={false} className="btn btn-primary btn-sm">
                  <Icon name="play" size={14} /> {formatDuration(selectedTime)}부터 보기
                </Link>
                <SceneLinkCopy key={sceneHref} href={sceneHref} />
                {comparisonHref && <SceneLinkCopy key={comparisonHref} href={comparisonHref} label="무대 비교 링크 복사" />}
                {!sequencePlaying && selectedSavedIndex > 0 && selectedSavedIndex < savedMatches.length - 1 &&
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => startSceneSequence(selectedSavedIndex)}>선택 구간부터 연속 미리보기</button>}
                {sceneSequence && sceneSequence.index > 0 && <button ref={previousSceneButton} type="button" className="btn btn-secondary btn-sm" onClick={() => moveSequence(-1)}>이전 구간</button>}
                {sceneSequence && sceneSequence.index < sceneSequence.starts.length - 1 && <button ref={nextSceneButton} type="button" className="btn btn-secondary btn-sm" onClick={() => moveSequence(1)}>다음 구간</button>}
              </div></details>}
            </div>
            <span className="home-hero-key-hint">{scenePoints.length > 1 && "← → 장면 이동 · Home 처음 · End 마지막 · "}Esc 닫기</span>
            {sceneError && lastScene !== null && (
              <div className="home-hero-scene-chips">
                <span className="home-hero-scene-error" role="status">장면을 불러오지 못했어요.</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                  const index = scenePoints.findIndex(point => point.start === lastScene);
                  (sceneButtons.current[index] ?? sceneToggle.current)?.focus({ preventScroll: true });
                  playScene(lastScene, sceneSequence && { ...sceneSequence, paused: false });
                }}>같은 장면 다시 시도</button>
              </div>
            )}
          </div>
        )}
    </section>
  );
}
