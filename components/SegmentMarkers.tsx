"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";

export interface Marker {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
}

interface SegmentMarkersProps {
  mediaId: string;
  /** 구간 목록 (장면 막대와 함께 쓰도록 플레이어가 들고 있다) */
  markers: Marker[];
  onChange: (markers: Marker[]) => void;
  currentTime: number;
  canEdit: boolean;
  /** 지금 재생 위치 (구간 시작·끝 지정용) */
  getTime: () => number;
  /** 구간을 처음부터 끝까지 한 번 재생 */
  onPlay: (marker: Marker) => void;
}

const range = (m: Marker) => `${formatDuration(m.startSec)}–${formatDuration(m.endSec)}`;

/** 재생 화면의 구간 마커("킬링파트" 등): 누르면 그 구간만 재생. 등록자·관리자는 지금 위치로 시작·끝을 찍어 추가 (위치는 장면 막대에 표시) */
export default function SegmentMarkers({ mediaId, markers, onChange, currentTime, canEdit, getTime, onPlay }: SegmentMarkersProps) {
  const toast = useToast();
  // 추가 중인 구간: 시작만 찍었으면 end가 없다
  const [draft, setDraft] = useState<{ start: number; end?: number; label: string } | null>(null);
  const [saving, setSaving] = useState(false);

  if (markers.length === 0 && !canEdit) return null;

  const markEnd = () => {
    if (!draft) return;
    const end = getTime();
    if (end - draft.start < 1) {
      toast("시작 지점보다 1초 이상 뒤에서 눌러 주세요", "error");
      return;
    }
    setDraft({ ...draft, end });
  };

  const save = async () => {
    if (draft?.end === undefined) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/media/${mediaId}/markers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: draft.label, startSec: draft.start, endSec: draft.end }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "구간을 저장하지 못했습니다");
      onChange([...markers, data.marker].sort((a, b) => a.startSec - b.startSec));
      setDraft(null);
      toast("구간을 저장했습니다", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "구간을 저장하지 못했습니다", "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (marker: Marker) => {
    const res = await fetch(`/api/media/${mediaId}/markers/${marker.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      toast("구간을 지우지 못했습니다", "error");
      return;
    }
    onChange(markers.filter(m => m.id !== marker.id));
    toast(`"${marker.label}" 구간을 지웠습니다`, "info");
  };

  const isCurrent = (m: Marker) => currentTime >= m.startSec && currentTime < m.endSec;

  return (
    <section className="segments" aria-label="구간">
      <div className="segment-list">
        <span className="segment-heading"><Icon name="flame" size={15} />구간</span>
        {markers.map(m => (
          <span key={m.id} className={`segment-chip${isCurrent(m) ? " is-current" : ""}`}>
            <button type="button" className="segment-play" onClick={() => onPlay(m)} title={`${m.label} 구간만 재생`}>
              <Icon name="play" size={12} />
              {m.label}
              <span className="segment-time">{range(m)}</span>
            </button>
            {canEdit && (
              <button type="button" className="segment-remove" onClick={() => remove(m)} aria-label={`${m.label} 구간 지우기`} title="구간 지우기">
                <Icon name="x" size={12} />
              </button>
            )}
          </span>
        ))}
        {markers.length === 0 && !draft && <span className="segment-empty">좋아하는 장면을 구간으로 저장해 두면 바로 다시 볼 수 있어요</span>}

        {canEdit && !draft && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ start: getTime(), label: "" })} title="지금 위치를 구간 시작으로">
            <Icon name="plus" size={15} />
            여기서 구간 시작
          </button>
        )}
        {draft && draft.end === undefined && (
          <span className="segment-draft" role="status">
            시작 {formatDuration(draft.start)}
            <button type="button" className="btn btn-primary btn-sm" onClick={markEnd}>여기까지</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(null)}>취소</button>
          </span>
        )}
        {draft && draft.end !== undefined && (
          <form className="segment-draft" onSubmit={e => { e.preventDefault(); save(); }}>
            <span>{formatDuration(draft.start)}–{formatDuration(draft.end)}</span>
            <label className="sr-only" htmlFor="segment-label">구간 이름</label>
            <input
              id="segment-label"
              className="input-field segment-input"
              value={draft.label}
              onChange={e => setDraft({ ...draft, label: e.target.value })}
              placeholder="킬링파트"
              maxLength={30}
              autoFocus
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>저장</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(null)}>취소</button>
          </form>
        )}
      </div>
    </section>
  );
}
