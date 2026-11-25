"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import PreviewVideo from "@/components/PreviewVideo";
import StickerTags from "@/components/StickerTags";
import { useToast } from "@/components/Toast";
import { getThumbnailSrc } from "@/lib/media-url";
import { formatMediaDate, formatDuration } from "@/lib/format-media";
import { featuredCaption, featuredMusic, featuredTitleParts } from "@/lib/featured-caption";
import { frameHue } from "@/lib/frame-hue";
import { HOVER_PREVIEW_OK, useMediaQuery } from "@/lib/use-media-query";
import { matchesSceneLabel, parseSceneTime, scenePreviewPoints } from "@/lib/highlight";
import type { StageOption } from "@/lib/stage-preview";

interface HomeHeroProps {
  initiallyOpen?: boolean;
  initialComparison?: { stageId?: string; start?: number };
  stages?: { media: HomeHeroProps["media"]; scenes: StageOption["scenes"] }[];
  reason?: string | null;
  media: {
    id: string;
    title: string;
    recordedAt?: Date | string | null;
    memo?: string | null;
    thumbnailPath?: string | null;
    durationSec?: number | null;
    markers?: { label: string; startSec: number }[];
    viewCount: number;
    isFavorite?: boolean;
    person?: { name: string } | null;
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
export default function HomeHero({ media: original, reason, stages = [], initiallyOpen = false, initialComparison }: HomeHeroProps) {
  const [stageIndex, setStageIndex] = useState(() => stages.findIndex(option => option.media.id === initialComparison?.stageId) + 1);
  const [stageChanged, setStageChanged] = useState(false);
  const stage = stages[stageIndex - 1];
  const media = stage?.media ?? original;
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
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
  const savedMatches = allScenesOpen ? scenePoints.filter(point => point.saved) : [];
  const savedSceneCount = allPoints.filter(point => point.saved).length;
  const hasMoreScenes = allPoints.length !== compactPoints.length || allPoints.some((point, i) => point.label !== compactPoints[i]?.label);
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
    if (!allScenesOpen || lastScene === null) return;
    const list = sceneList.current;
    const selected = list?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!list || !selected) return;
    const viewport = list.getBoundingClientRect();
    const choice = selected.getBoundingClientRect();
    if (choice.top < viewport.top || choice.bottom > viewport.bottom) {
      list.scrollTop += (choice.top + choice.bottom - viewport.top - viewport.bottom) / 2;
    }
  }, [allScenesOpen, lastScene, needle]);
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
    const starts = savedMatches.map(point => point.start);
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
      if (scenePickerOpen && hoverPoints.length && !sequencePlaying) {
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
  }, [canPreview, scenePickerOpen, hoverPoints, media.id, sequencePlaying]);
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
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
          <span className="home-hero-rule" aria-hidden="true" />
          오늘의 한 장
        </span>
        {media.person && <span className="home-hero-person">{media.person.name}</span>}
        <div className="home-hero-heading">
          <h2 className="home-hero-title" id="home-hero-title" title={media.title} data-short={Array.from(titleParts.title).length <= 18 || undefined}>
            {titleParts.title}
          </h2>
          {titleParts.credit && <p className="home-hero-credit">{titleParts.credit}</p>}
        </div>
        {photoCaption && <span className="sr-only">{photoCaption}</span>}
        <div className="home-hero-actions">
          <Link href={`/play/${media.id}`} className="btn btn-primary btn-lg">
            <Icon name="play" size={16} />
            지금 보기
          </Link>
          <FavoriteButton key={media.id} mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} />
          {compactPoints.length > 0 && (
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
              장면 미리보기
            </button>
          )}
        </div>
        {(duration || tags.length > 0) && (
          <div className="home-hero-meta">
            {duration && <span>{duration}</span>}
            <StickerTags names={tags} max={HERO_TAGS} />
          </div>
        )}
        {reason && !stage && <p className="home-hero-reason">{reason}</p>}
        {scenePickerOpen && compactPoints.length > 0 && (
          <div className="home-hero-scene-picker" id="home-hero-scene-picker" aria-label="미리 볼 시점">
            <div className="home-hero-scene-heading">
              <span className="home-hero-scene-title"><Icon name="film" size={16} /> 5초 미리보기</span>
              {canPreview && !sequencePlaying && scenePoints.length > 1 && (
                <span className="home-hero-scene-label">사진 위에서 마우스를 좌우로 움직여 보세요</span>
              )}
              {swipeEnabled && !canPreview && (
                <span className="home-hero-scene-label scene-touch-hint">사진을 좌우로 밀어 장면을 바꿔 보세요</span>
              )}
            </div>
            {stages.length > 0 && (
              <div className="home-hero-stage-row">
                <span className="home-hero-scene-title" id="home-hero-stage-label">비교할 무대</span>
                <div className="home-hero-stage-options" role="group" aria-labelledby="home-hero-stage-label">
                  {stageChoices.map((choice, index) => (
                    <button key={choice.id} type="button" className="home-hero-stage-option"
                      title={choice.title} aria-pressed={index === stageIndex} onClick={() => switchStage(index)}>
                      <span className="home-hero-stage-cover">
                        {choice.thumb
                          ? <Image src={choice.thumb} alt="" fill unoptimized sizes="220px" />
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
                <span role="status" className={selectedStageScene ? "home-hero-scene-label" : "sr-only"}>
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
            {hasMoreScenes && (
              <button
                type="button"
                className="btn home-hero-scene-disclosure"
                aria-expanded={allScenesOpen}
                aria-controls="home-scene-options"
                onClick={() => {
                  updateSceneQuery("");
                  setAllScenesOpen(open => !open);
                }}
              >
                <Icon name="listVideo" size={18} />
                <span className="home-hero-scene-disclosure-label">{allScenesOpen ? "전체 구간 접기" : "전체 구간 보기"}</span>
                <span className="home-hero-scene-count">{savedSceneCount}개</span>
                <Icon name={allScenesOpen ? "chevronUp" : "chevronDown"} size={16} />
              </button>
            )}
            {allScenesOpen && <input type="search" className="input-field" aria-label="곡명, 구간 이름 또는 시작 시각 검색"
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
              {savedMatches.length > 0 && <div className="home-hero-scene-chips home-hero-scene-transport">
                {savedMatches.length > 1 && <button ref={sequenceToggle} type="button" className="btn btn-secondary btn-sm" onClick={() => {
                  if (sequencePlaying) {
                    stopSceneSequence();
                  } else {
                    startSceneSequence(0);
                  }
                }}>{sequencePlaying ? "연속 미리보기 중지" : "연속 미리보기"}</button>}
                {sceneSequence && !sceneError && (
                  <button ref={pauseSequenceButton} type="button" className="btn btn-secondary btn-sm" onClick={() => {
                    setSceneSequence(current => current && { ...current, paused: !current.paused });
                  }}>{sceneSequence.paused ? "계속 보기" : "일시 정지"}</button>
                )}
                {!sequencePlaying && selectedSavedIndex > 0 && selectedSavedIndex < savedMatches.length - 1 && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                    sequenceToggle.current?.focus({ preventScroll: true });
                    startSceneSequence(selectedSavedIndex);
                  }}>선택 구간부터 연속 미리보기</button>
                )}
                {sceneSequence && sceneSequence.index > 0 && <button ref={previousSceneButton} type="button" className="btn btn-secondary btn-sm" onClick={() => moveSequence(-1)}>
                  이전 구간
                </button>}
                {sceneSequence && sceneSequence.index < sceneSequence.starts.length - 1 && <button ref={nextSceneButton} type="button" className="btn btn-secondary btn-sm" onClick={() => moveSequence(1)}>
                  다음 구간
                </button>}
                {allScenesOpen && <span role="status" className={sequencePlaying ? "home-hero-scene-label" : "sr-only"}>
                  {sceneSequence && `${sceneSequence.index + 1} / ${sceneSequence.starts.length} 구간`}
                </span>}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                  const pool = savedMatches.length > 1 ? savedMatches.filter(point => point.start !== lastScene) : savedMatches;
                  const choice = pool[Math.floor(Math.random() * pool.length)];
                  playScene(choice.start);
                }}>랜덤 구간</button>
              </div>}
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
              {sceneHref && <div className="home-hero-scene-chips home-hero-scene-footer">
                <Link href={sceneHref} prefetch={false} className="btn btn-primary btn-sm">
                  <Icon name="play" size={14} /> {formatDuration(selectedTime)}부터 보기
                </Link>
                <SceneLinkCopy key={sceneHref} href={sceneHref} />
                {comparisonHref && <SceneLinkCopy key={comparisonHref} href={comparisonHref} label="무대 비교 링크 복사" />}
              </div>}
            </div>
            <span className="home-hero-scene-label scene-key-hint">{scenePoints.length > 1 && "← → 장면 이동 · Home 처음 · End 마지막 · "}Esc 닫기</span>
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
          <span className="home-hero-media">
            {thumb && <Image key={media.id} src={thumb} alt="" fill unoptimized priority className="home-hero-img"
              onLoad={event => {
                if (stageChanged) event.currentTarget.dataset.stageTransition = "true";
                const hue = frameHue(event.currentTarget);
                const hero = event.currentTarget.closest<HTMLElement>(".home-hero");
                if (hue !== null) hero?.style.setProperty("--sleeve-color", `hsl(${hue} 64% 60%)`);
                else hero?.style.removeProperty("--sleeve-color");
              }} />}
            {sceneStart !== null ? (
              <PreviewVideo
                key={`${media.id}-${sceneStart}-${sceneToken}`}
                mediaId={media.id}
                durationSec={media.durationSec}
                sceneStartSec={mapped?.start ?? sceneStart}
                scenePaused={sceneSequence?.paused}
                sceneLabel={allPoints.find(point => point.start === sceneStart)?.label}
                onSceneEnd={finishScene}
                onSceneError={handleSceneError}
              />
            ) : canPreview && !scenePickerOpen ? <PreviewVideo mediaId={media.id} durationSec={media.durationSec} /> : null}
          </span>
          {photoCaption && (
            <span className="home-hero-card-caption">
              {music.stage && <span className="home-hero-caption-stage" title={music.stage}>{music.stage}</span>}
              {recordedDate && <span className="home-hero-caption-date">촬영 {recordedDate}</span>}
            </span>
          )}
        </span>
      </Link>
    </section>
  );
}
