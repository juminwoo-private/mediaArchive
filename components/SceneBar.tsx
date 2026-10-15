"use client";

import { useRef, useState } from "react";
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
  onSeek: (seconds: number) => void;
}

const percent = (sec: number, duration: number) => `${Math.min(100, Math.max(0, (sec / duration) * 100))}%`;

/**
 * 플레이어 아래 장면 막대: 챕터 칸, 구간 강조, 지금 위치.
 * 마우스를 올리면 그 시각의 장면 이미지·시각·챕터 이름을 보여 주고, 누르면 그 시각으로 옮긴다.
 * (키보드는 플레이어 단축키와 아래 챕터·구간 버튼으로 같은 일을 할 수 있어 막대 자체는 화면 읽기에서 뺀다)
 */
export default function SceneBar({ duration, currentTime, chapters, segments, preview, onSeek }: SceneBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; width: number; time: number } | null>(null);

  const timeAt = (clientX: number) => {
    const rect = barRef.current!.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
    return { x, width: rect.width, time: (x / rect.width) * duration };
  };

  const hoverChapter = hover && chapters.find(c => hover.time >= c.startSec && hover.time < c.endSec);
  const tileIndex = hover && preview ? Math.min(Math.floor(hover.time / preview.interval), preview.columns * preview.rows - 1) : 0;
  const tooltipWidth = preview?.tileWidth ?? 120;
  // 말풍선이 막대 양 끝에서 잘리지 않도록 가운데 위치를 안쪽으로 당긴다
  const tooltipLeft = hover ? Math.min(Math.max(hover.x, tooltipWidth / 2), hover.width - tooltipWidth / 2) : 0;

  return (
    <div
      ref={barRef}
      className="scene-bar"
      aria-hidden="true"
      onPointerMove={e => setHover(timeAt(e.clientX))}
      onPointerLeave={() => setHover(null)}
      onClick={e => onSeek(timeAt(e.clientX).time)}
    >
      <div className="scene-track">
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
            {hoverChapter && <span>{hoverChapter.label}</span>}
          </span>
        </div>
      )}
    </div>
  );
}
