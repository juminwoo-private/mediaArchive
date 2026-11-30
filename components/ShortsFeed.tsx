"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle } from "@/lib/format-media";
import { highlightRange } from "@/lib/highlight";
import { countView } from "@/lib/count-view";
import { useShortGestures } from "./useShortGestures";

export interface ShortItem {
  id: string;
  title: string;
  thumbnailPath: string | null;
  durationSec: number | null;
  person: { name: string } | null;
  isFavorite: boolean;
  /** 720p 사본이 있으면 그것으로 튼다 (휴대폰·바깥 회선에서 가볍게) */
  lowQuality: boolean;
  /** 첫 구간 마커. 있으면 그 구간을 하이라이트로 튼다 */
  marker: { label: string; startSec: number; endSec: number } | null;
}

// 현재 영상 앞뒤로 이만큼만 영상을 불러 둔다 (나머지는 썸네일만)
const PRELOAD_RANGE = 1;
// 이만큼 넘게 실제로 재생돼야 "본 영상"으로 센다 (조회수·나의 리포트)
const VIEW_AFTER_SEC = 5;
// timeupdate 사이 간격이 이보다 크면 탐색(건너뛰기)으로 보고 시청 시간에 넣지 않는다
const MAX_TICK_SEC = 1.5;

/** 세로로 넘기며 보는 쇼츠 — 지금 화면을 채운 영상의 하이라이트를 틀고, 끝나면 다음 영상으로 넘어간다 */
export default function ShortsFeed({ items, trackWatch }: { items: ShortItem[]; trackWatch: boolean }) {
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  // 영상 한 개가 목록 높이를 꽉 채우므로, 스크롤 위치로 지금 보이는 영상을 정한다
  const handleScroll = () => {
    const list = listRef.current;
    if (list) setActive(Math.round(list.scrollTop / list.clientHeight));
  };

  const goTo = useCallback((index: number) => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
  }, []);

  // ↑↓·J/K로 넘기기, M으로 소리 켜고 끄기
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || target.isContentEditable || target.closest("dialog") || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      const step = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
      if (step) {
        e.preventDefault();
        goTo(active + step);
      } else if (e.key === "m") {
        setMuted(m => !m);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active, goTo]);

  if (items.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon"><Icon name="smartphone" size={28} /></div>
        <h1 className="empty-state-title">볼 수 있는 영상이 없습니다</h1>
        <p className="empty-state-desc">영상을 추가하면 여기서 세로로 넘기며 볼 수 있어요.</p>
      </div>
    );
  }

  return (
    <div className="shorts" ref={listRef} onScroll={handleScroll} aria-label="쇼츠">
      <h1 className="sr-only">쇼츠</h1>
      {items.map((item, index) => (
        <section key={item.id} className="short" data-index={index} aria-label={item.title}>
          {Math.abs(index - active) <= PRELOAD_RANGE ? (
            <ShortVideo
              item={item}
              active={index === active}
              muted={muted}
              toggleMuted={() => setMuted(m => !m)}
              trackWatch={trackWatch}
              onFinish={index < items.length - 1 ? () => goTo(index + 1) : undefined}
            />
          ) : (
            <ShortPoster item={item} />
          )}
        </section>
      ))}
    </div>
  );
}

function ShortPoster({ item }: { item: ShortItem }) {
  const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
  return thumb ? <Image className="short-media" src={thumb} alt="" fill unoptimized /> : <span className="short-media" />;
}

interface ShortVideoProps {
  item: ShortItem;
  active: boolean;
  muted: boolean;
  toggleMuted: () => void;
  /** 로그인 사용자면 본 시간을 서버에 기록 (나의 리포트) */
  trackWatch: boolean;
  /** 하이라이트가 끝나면 호출 (다음 영상으로). 마지막 영상이면 없어서 하이라이트를 다시 튼다 */
  onFinish?: () => void;
}

// 쇼츠로 본 시간 저장. 다른 화면으로 떠나는 순간에도 전송되도록 keepalive
function saveShortsWatch(mediaId: string, sec: number) {
  fetch(`/api/shorts-watch/${mediaId}`, { method: "POST", body: JSON.stringify({ sec: Math.round(sec) }), keepalive: true }).catch(() => {});
}

function ShortVideo({ item, active, muted, toggleMuted, trackWatch, onFinish }: ShortVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const favoriteRef = useRef<{ add: () => boolean }>(null);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loop, setLoop] = useState(false);
  const { start, length } = highlightRange(item.durationSec, item.marker);
  // 실제로 재생된 시간(초). 이 영상에서 벗어날 때 쇼츠 기록에 더한다
  const watch = useRef({ sec: 0, lastTime: -1, finished: false });

  // 보이면 하이라이트 처음부터 재생, 벗어나면 멈추고 본 시간을 기록
  useEffect(() => {
    const video = videoRef.current;
    const w = watch.current;
    if (!video || !active) return;
    video.currentTime = start;
    w.finished = false;
    video.play().catch(() => setPaused(true));
    return () => {
      video.pause();
      if (w.sec >= VIEW_AFTER_SEC && trackWatch) saveShortsWatch(item.id, w.sec);
      w.sec = 0;
      w.lastTime = -1;
    };
  }, [active, start, item.id, trackWatch]);

  const finish = () => {
    const video = videoRef.current;
    if (!video || watch.current.finished) return;
    if (onFinish && !loop) {
      watch.current.finished = true;
      onFinish();
    } else {
      replayHighlight();
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || !active) return;
    const w = watch.current;
    const tick = video.currentTime - w.lastTime;
    const playedSeconds = tick / video.playbackRate;
    if (!video.seeking && w.lastTime >= 0 && playedSeconds > 0 && playedSeconds < MAX_TICK_SEC) {
      const before = w.sec;
      w.sec += playedSeconds;
      if (before < VIEW_AFTER_SEC && w.sec >= VIEW_AFTER_SEC) countView(item.id);
    }
    w.lastTime = video.currentTime;
    setProgress(Math.min(1, Math.max(0, (video.currentTime - start) / length)));
    if (video.currentTime >= start + length) finish();
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  };
  function replayHighlight() {
    const video = videoRef.current;
    if (!video) return;
    watch.current.lastTime = -1;
    watch.current.finished = false;
    video.currentTime = start;
    video.play().catch(() => {});
  }
  const changeRate = useCallback((rate: number) => {
    const video = videoRef.current;
    if (!video || (rate > 1 && video.paused)) return false;
    video.playbackRate = rate;
    return true;
  }, []);
  const { zoom, cycleZoom, heart, speedUp, handlers } = useShortGestures(active, changeRate, togglePlay, () => favoriteRef.current?.add() ?? false);

  return (
    <>
      <video
        ref={videoRef}
        className="short-media"
        src={`/api/stream?id=${item.id}&type=video${item.lowQuality ? "&q=720" : ""}#t=${start}`}
        poster={getThumbnailSrc(item.id, item.thumbnailPath) ?? undefined}
        muted={muted}
        playsInline
        preload={active ? "auto" : "metadata"}
        style={zoom > 1 ? { scale: zoom } : undefined}
        {...handlers}
        onSeeking={() => { watch.current.lastTime = -1; }}
        onPlay={() => { setFailed(false); setPaused(false); }}
        onPause={() => setPaused(true)}
        onError={() => setFailed(true)}
        onTimeUpdate={handleTimeUpdate}
        onEnded={finish}
      />
      {active && <>
        {speedUp && <span className="short-speed" role="status">2.0×</span>}
        {heart && <span key={heart.stamp} className="short-heart" aria-hidden="true" style={{ left: heart.x, top: heart.y }}>
          <Icon name="heart" size={68} fill="currentColor" />
          <Icon name="sparkles" size={24} />
        </span>}
        <div className="short-info">
          {item.marker && <button type="button" className="short-marker" onClick={replayHighlight} title="구간 처음부터 재생">
            <Icon name="flame" size={13} />{item.marker.label}
          </button>}
          {item.person && <span className="short-person">{item.person.name}</span>}
          <p className="short-title" title={item.title}>{displayTitle(item.title)}</p>
        </div>
        <div className="short-actions">
          <button type="button" className="short-action" onClick={toggleMuted} aria-pressed={!muted} aria-label={muted ? "소리 켜기" : "소리 끄기"} title="소리 (M)">
            <Icon name={muted ? "volumeX" : "volume2"} size={22} />
          </button>
          <FavoriteButton mediaId={item.id} initialFavorite={item.isFavorite} variant="card" addRef={favoriteRef} />
          <button type="button" className="short-action" onClick={() => setLoop(value => !value)} aria-pressed={loop} aria-label="하이라이트 반복" title="하이라이트 반복">
            <Icon name="refresh" size={20} />
          </button>
          <button type="button" className="short-action short-zoom" onClick={cycleZoom} aria-label={`화면 확대 · 현재 ${Number(zoom.toFixed(1))}배`} title="화면 확대">
            {Number(zoom.toFixed(1))}×
          </button>
          <Link href={`/play/${item.id}`} className="short-action" aria-label="전체 화면으로 보기" title="전체 보기">
            <Icon name="externalLink" size={20} />
          </Link>
        </div>
      </>}
      {active && (
        <span className="short-progress" aria-hidden="true">
          <span style={{ width: `${progress * 100}%` }} />
        </span>
      )}
      {active && failed && (
        <div className="short-unavailable" role="status">
          <p>쇼츠 영상을 불러오지 못했어요.</p>
          <Link href={`/play/${item.id}`} className="btn btn-secondary">전체 영상 열기</Link>
        </div>
      )}
      {active && paused && !failed && (
        <button type="button" className="short-play" onClick={togglePlay} aria-label="재생">
          <Icon name="play" size={28} />
        </button>
      )}
    </>
  );
}
