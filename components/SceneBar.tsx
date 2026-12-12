"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSceneReplays } from "@/lib/use-scene-replays";
import { formatDuration } from "@/lib/format-media";
import type { PreviewInfo } from "@/lib/media-preview";
import type { Marker } from "@/components/SegmentMarkers";

interface SceneBarProps {
  duration: number;
  currentTime: number;
  chapters: Marker[];
  segments: Marker[];
  /** 탐색 미리보기 이미지 (없으면 시각·챕터 이름만) */
  preview: PreviewInfo | null;
  reactions?: { timeSec: number; count: number; emoji?: string }[];
  outfits?: { id: string; timeSec: number; description: string; brand?: string; product?: string }[];
  onSeek: (seconds: number) => void;
  bookmarkKey?: string;
}

const percent = (sec: number, duration: number) => `${Math.min(100, Math.max(0, (sec / duration) * 100))}%`;
const BOOKMARK_EVENT = "archive-scene-bookmarks";
const noBookmarks = () => "";
function subscribeBookmarks(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(BOOKMARK_EVENT, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(BOOKMARK_EVENT, update);
  };
}

/**
 * 플레이어 아래 장면 막대: 챕터 칸, 구간 강조, 반응 봉우리/핀, 지금 위치.
 * 마우스를 올리면 그 시각의 장면 이미지·시각·챕터/반응 정보를 보여 주고,
 * 막대나 반응 핀을 누르면 정확히 그 시각으로 옮긴다.
 */
export default function SceneBar({ duration, currentTime, chapters, segments, preview, reactions = [], outfits = [], onSeek, bookmarkKey }: SceneBarProps) {
  const { counts, size } = useSceneReplays(bookmarkKey, currentTime, duration);
  const barRef = useRef<HTMLDivElement>(null);
  const touch = useRef<number | null>(null);
  const [hover, setHover] = useState<{ x: number; width: number; time: number } | null>(null);
  const storageKey = bookmarkKey ? `media-archive:scene-bookmarks:${bookmarkKey}` : null;
  const saved = useSyncExternalStore(subscribeBookmarks, () => {
    try { return storageKey ? localStorage.getItem(storageKey) ?? "" : ""; }
    catch { return ""; }
  }, noBookmarks);
  const bookmarks = useMemo(() => saved.split(",").filter(Boolean).map(Number)
    .filter(time => Number.isFinite(time) && time >= 0 && time <= duration), [saved, duration]);
  const bookmark = Math.floor(Math.min(duration, Math.max(0, currentTime)));
  const isSaved = bookmarks.includes(bookmark);
  const toggleBookmark = (time: number) => {
    if (!storageKey) return;
    const next = bookmarks.includes(time) ? bookmarks.filter(item => item !== time) : [...bookmarks.slice(-99), time];
    try {
      localStorage.setItem(storageKey, next.join(","));
      window.dispatchEvent(new Event(BOOKMARK_EVENT));
    } catch { /* Playback stays available when browser storage is blocked. */ }
  };

  const timeAt = (clientX: number) => {
    const rect = barRef.current!.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
    return { x, width: rect.width, time: rect.width > 0 ? (x / rect.width) * duration : 0 };
  };

  // 같은 초의 반응을 모아 정확한 초 위치의 핀 목록과 부드러운 곡선 중심점으로 만든다
  const reactionPins = useMemo(() => {
    if (!reactions.length || duration <= 0) return [];
    const bySec = new Map<number, { timeSec: number; count: number; topEmoji: string; topCount: number }>();
    for (const r of reactions) {
      if (!Number.isFinite(r.timeSec) || r.timeSec < 0 || r.count <= 0) continue;
      const clampedSec = Math.min(duration, Math.max(0, r.timeSec));
      const key = Math.floor(clampedSec);
      const existing = bySec.get(key);
      if (!existing) {
        bySec.set(key, {
          timeSec: key,
          count: r.count,
          topEmoji: r.emoji ?? "🔥",
          topCount: r.count,
        });
      } else {
        existing.count += r.count;
        if (r.count > existing.topCount && r.emoji) {
          existing.topEmoji = r.emoji;
          existing.topCount = r.count;
        }
      }
    }
    return [...bySec.values()].sort((a, b) => a.timeSec - b.timeSec);
  }, [reactions, duration]);

  const hoverChapter = hover && chapters.find(c => hover.time >= c.startSec && hover.time < c.endSec);
  const hoverMarker = hover && segments.find(marker => hover.time >= marker.startSec && hover.time <= marker.endSec);
  const hoverBookmark = hover && bookmarks.find(time => Math.abs(time - hover.time) <= Math.max(1, duration * .01));
  const hoverReaction = hover && duration > 0
    ? reactionPins.find(p => Math.abs(p.timeSec - hover.time) <= Math.max(1.5, duration * 0.015))
    : undefined;
  const tileIndex = hover && preview ? Math.min(Math.floor(hover.time / preview.interval), preview.columns * preview.rows - 1) : 0;
  const tooltipWidth = preview?.tileWidth ?? 120;
  // 말풍선이 막대 양 끝에서 잘리지 않도록 가운데 위치를 안쪽으로 당긴다
  const tooltipLeft = hover ? hover.width < tooltipWidth ? hover.width / 2
    : Math.min(Math.max(hover.x, tooltipWidth / 2), hover.width - tooltipWidth / 2) : 0;

  // 반응이 찍힌 정확한 백분율 좌표(centerX)를 중심으로 고해상도 봉우리를 그려 재생 헤드와 어긋나지 않게 한다
  const curvePath = useMemo(() => {
    if (!reactionPins.length || duration <= 0) return null;
    const samples = 120;
    const sigma = 1.25;
    const values = new Array<number>(samples + 1).fill(0);
    for (const pin of reactionPins) {
      const centerPct = (pin.timeSec / duration) * 100;
      for (let i = 0; i <= samples; i++) {
        const xPct = (i / samples) * 100;
        const dist = xPct - centerPct;
        if (Math.abs(dist) > sigma * 3.5) continue;
        values[i] += pin.count * Math.exp(-(dist * dist) / (2 * sigma * sigma));
      }
    }
    const max = Math.max(...values);
    if (max <= 0) return null;
    const coords = values.map((v, i) => {
      const x = Number(((i / samples) * 100).toFixed(2));
      const y = Number((22 - (v / max) * 18).toFixed(2));
      return `${x},${y}`;
    });
    return {
      line: `M${coords.join(" L")}`,
      fill: `M0,24 L${coords.join(" L")} L100,24 Z`,
    };
  }, [reactionPins, duration]);

  return (<>
    <div
      ref={barRef}
      className="scene-bar"
      role="slider"
      tabIndex={0}
      aria-label="장면 탐색"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={Math.min(duration, Math.max(0, currentTime))}
      aria-valuetext={formatDuration(currentTime)}
      onKeyDown={event => {
        const target = { ArrowLeft: currentTime - 5, ArrowDown: currentTime - 5, ArrowRight: currentTime + 5, ArrowUp: currentTime + 5, Home: 0, End: duration }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        onSeek(Math.min(duration, Math.max(0, target)));
      }}
      onPointerDown={event => {
        if (event.pointerType === "mouse" || !event.isPrimary || (event.target as HTMLElement).closest("button")) return;
        touch.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        setHover(timeAt(event.clientX));
      }}
      onPointerMove={event => {
        if (event.pointerType === "mouse" || touch.current === event.pointerId) setHover(timeAt(event.clientX));
      }}
      onPointerLeave={() => { if (touch.current === null) setHover(null); }}
      onPointerUp={event => {
        if (touch.current !== event.pointerId) return;
        touch.current = null;
        onSeek(timeAt(event.clientX).time);
        setHover(null);
      }}
      onPointerCancel={() => { touch.current = null; setHover(null); }}
      onClick={event => { if (event.nativeEvent instanceof PointerEvent ? event.nativeEvent.pointerType !== "touch" && event.nativeEvent.pointerType !== "pen" : event.detail > 0) onSeek(timeAt(event.clientX).time); }}
    >
      {curvePath && (
        <svg className="scene-reaction-curve" viewBox="0 0 100 24" preserveAspectRatio="none">
          <path d={curvePath.fill} className="scene-reaction-fill" />
          <path d={curvePath.line} className="scene-reaction-line" />
        </svg>
      )}
      <div className="scene-track">
        {counts.map((count, i) => count > 1 && <span key={i} className="scene-replay" aria-hidden="true"
          style={{ left: percent(i * size, duration), width: percent(Math.min(size, duration - i * size), duration), opacity: Math.min(1, count / 4) }} />)}
        <span className="scene-played" style={{ width: percent(currentTime, duration) }} />
        {chapters.map(c => (
          <span key={c.id} className="scene-chapter" style={{ left: percent(c.startSec, duration) }} />
        ))}
        {segments.map(s => (
          <span
            key={s.id}
            className="scene-segment"
            style={{ left: percent(s.startSec, duration), width: `max(4px, ${percent(s.endSec - s.startSec, duration)})` }}
          />
        ))}
        {outfits.map(o => (
          <span
            key={o.id}
            className="scene-outfit-pin"
            style={{ left: percent(o.timeSec, duration) }}
            title={`${formatDuration(o.timeSec)} 착장`}
          />
        ))}
        {bookmarks.map(time => <span key={time} className="scene-bookmark" style={{ left: percent(time, duration) }} />)}
        {reactionPins.map(pin => (
          <button
            key={pin.timeSec}
            type="button"
            tabIndex={-1}
            className="scene-reaction-pin"
            style={{ left: percent(pin.timeSec, duration) }}
            title={`${formatDuration(pin.timeSec)} ${pin.topEmoji} 반응 (${pin.count}개 · 클릭하면 이동)`}
            onClick={e => {
              e.stopPropagation();
              onSeek(pin.timeSec);
            }}
          />
        ))}
        <span className="scene-head" style={{ left: percent(currentTime, duration) }} />
      </div>

      {hover && (
        <div className="scene-tooltip" style={{ left: tooltipLeft, width: tooltipWidth }}>
          {preview && (
            <span
              className="scene-thumb"
              style={{
                width: preview.tileWidth,
                height: preview.tileHeight,
                backgroundImage: `url(${JSON.stringify(preview.src)})`,
                backgroundPosition: `-${(tileIndex % preview.columns) * preview.tileWidth}px -${Math.floor(tileIndex / preview.columns) * preview.tileHeight}px`,
              }}
            />
          )}
          <span className="scene-tooltip-text">
            <strong>{formatDuration(hover.time)}</strong>
            {counts[Math.floor(hover.time / size)] > 1 && <span>이 탭에서 {counts[Math.floor(hover.time / size)]}회 재생한 구간</span>}
            {hoverReaction && <span>{hoverReaction.topEmoji} 반응 {hoverReaction.count}개</span>}
            {hoverChapter && <span>{hoverChapter.label}</span>}
            {hoverMarker && <span>{hoverMarker.label}</span>}
            {hoverBookmark !== undefined && hoverBookmark !== null && <span>북마크 · {formatDuration(hoverBookmark)}</span>}
          </span>
        </div>
      )}
    </div>
    {bookmarkKey && <div className="scene-bookmark-actions" aria-label="장면 북마크">
      <button type="button" className="btn btn-ghost btn-sm" aria-pressed={isSaved} onClick={() => toggleBookmark(bookmark)}>
        {isSaved ? "현재 위치 북마크 삭제" : "현재 위치 북마크 추가"}
      </button>
      {[...bookmarks].sort((a, b) => a - b).map(time => (
        <button key={time} type="button" className="chip" onClick={() => onSeek(time)} aria-label={`${formatDuration(time)} 북마크로 이동`}>{formatDuration(time)}</button>
      ))}
    </div>}
  </>);
}
