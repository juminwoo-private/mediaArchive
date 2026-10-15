"use client";

import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import type { Marker } from "@/components/SegmentMarkers";

interface ChapterListProps {
  mediaId: string;
  chapters: Marker[];
  currentTime: number;
  canEdit: boolean;
  /** 챕터 시작으로 옮겨 계속 재생 */
  onJump: (chapter: Marker) => void;
  onRemoved: (id: string) => void;
}

/** 재생 화면의 챕터 칩 (원본에서 가져온 장면 목록). 구간과 달리 끝에서 멈추지 않는다 */
export default function ChapterList({ mediaId, chapters, currentTime, canEdit, onJump, onRemoved }: ChapterListProps) {
  const toast = useToast();
  if (chapters.length === 0) return null;

  const remove = async (chapter: Marker) => {
    const res = await fetch(`/api/media/${mediaId}/markers/${chapter.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      toast("챕터를 지우지 못했습니다", "error");
      return;
    }
    onRemoved(chapter.id);
    toast(`"${chapter.label}" 챕터를 지웠습니다`, "info");
  };

  return (
    <section className="chapters" aria-label="챕터">
      <span className="segment-heading"><Icon name="listVideo" size={15} />챕터</span>
      <div className="chapter-list">
        {chapters.map(c => {
          const current = currentTime >= c.startSec && currentTime < c.endSec;
          return (
            <span key={c.id} className={`segment-chip${current ? " is-current" : ""}`}>
              <button type="button" className="segment-play" onClick={() => onJump(c)} aria-current={current || undefined} title={`${c.label}부터 재생`}>
                <span className="segment-time">{formatDuration(c.startSec)}</span>
                {c.label}
              </button>
              {canEdit && (
                <button type="button" className="segment-remove" onClick={() => remove(c)} aria-label={`${c.label} 챕터 지우기`} title="챕터 지우기">
                  <Icon name="x" size={12} />
                </button>
              )}
            </span>
          );
        })}
      </div>
    </section>
  );
}
