"use client";

import { useMemo, useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import { formatChaptersText, parseChapterLines } from "@/lib/chapter-parse";
import type { Marker } from "@/components/SegmentMarkers";

interface ChapterListProps {
  mediaId: string;
  chapters: Marker[];
  currentTime: number;
  canEdit: boolean;
  duration?: number;
  hasSourceUrl?: boolean;
  getTime?: () => number;
  /** 챕터 시작으로 옮겨 계속 재생 */
  onJump: (chapter: Marker) => void;
  onRemoved: (id: string) => void;
  onChaptersChange?: (chapters: Marker[]) => void;
}

/**
 * 재생 화면의 챕터 칩 & 편집기.
 * - 원본에서 가져오거나 사용자가 "00:00 곡명" 형식으로 직접 나누어 재생·검색·앨범 트랙 연결에 활용한다.
 */
export default function ChapterList({
  mediaId,
  chapters,
  currentTime,
  canEdit,
  duration,
  hasSourceUrl = false,
  getTime,
  onJump,
  onRemoved,
  onChaptersChange,
}: ChapterListProps) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  const parsedPreview = useMemo(() => parseChapterLines(draft, duration), [draft, duration]);

  if (chapters.length === 0 && (!canEdit || !onChaptersChange)) return null;

  const toggleEditor = () => {
    if (editing) {
      setEditing(false);
      return;
    }
    setDraft(formatChaptersText(chapters));
    setEditing(true);
  };

  const appendCurrentTime = () => {
    if (!getTime) return;
    const sec = Math.max(0, Math.floor(getTime()));
    const line = formatChaptersText([{ startSec: sec, label: "새 챕터" }]);
    setDraft(prev => (prev.trim() ? `${prev.trimEnd()}\n${line}` : line));
  };

  const importFromSource = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/chapters`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast(data?.error || "원본에서 챕터를 불러오지 못했습니다.", "error");
        return;
      }
      if (Array.isArray(data?.chapters) && data.imported > 0) {
        onChaptersChange?.(data.chapters);
        setDraft(formatChaptersText(data.chapters));
        toast(`원본에서 챕터 ${data.imported}개를 불러왔습니다.`, "success");
      } else {
        toast(data?.message || "원본 영상에 등록된 챕터가 없습니다. 타임스탬프를 직접 입력해 보세요.", "info");
      }
    } catch {
      toast("원본에서 챕터를 불러오지 못했습니다.", "error");
    } finally {
      setImporting(false);
    }
  };

  const saveDraft = async () => {
    if (saving || !onChaptersChange) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/chapters`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: draft, durationSec: duration }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast(data?.error || "챕터를 저장하지 못했습니다.", "error");
        return;
      }
      const nextChapters = Array.isArray(data?.chapters) ? data.chapters : [];
      onChaptersChange(nextChapters);
      setEditing(false);
      toast(nextChapters.length > 0 ? `챕터 ${nextChapters.length}개를 저장했습니다.` : "챕터를 모두 비웠습니다.", "success");
    } catch {
      toast("챕터를 저장하지 못했습니다.", "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (chapter: Marker) => {
    const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/markers/${chapter.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      toast("챕터를 지우지 못했습니다", "error");
      return;
    }
    onRemoved(chapter.id);
    toast(`"${chapter.label}" 챕터를 지웠습니다`, "info");
  };

  return (
    <section className="chapters" aria-label="챕터">
      <div className="chapter-head">
        <span className="segment-heading">
          <Icon name="listVideo" size={15} />
          챕터{chapters.length > 0 ? ` (${chapters.length})` : ""}
        </span>
        {canEdit && onChaptersChange && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={toggleEditor}
            aria-expanded={editing}
          >
            <Icon name={editing ? "chevronUp" : "pencil"} size={13} />
            {editing ? "닫기" : chapters.length > 0 ? "챕터 편집" : "챕터 나누기"}
          </button>
        )}
      </div>

      {chapters.length > 0 && (
        <div className="chapter-list">
          {chapters.map(c => {
            const current = currentTime >= c.startSec && currentTime < c.endSec;
            return (
              <span key={c.id} className={`segment-chip${current ? " is-current" : ""}`}>
                <button
                  type="button"
                  className="segment-play"
                  onClick={() => onJump(c)}
                  aria-current={current || undefined}
                  title={`${c.label}부터 재생`}
                >
                  <span className="segment-time">{formatDuration(c.startSec)}</span>
                  {c.label}
                </button>
                {canEdit && (
                  <button
                    type="button"
                    className="segment-remove"
                    onClick={() => remove(c)}
                    aria-label={`${c.label} 챕터 지우기`}
                    title="챕터 지우기"
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {editing && (
        <div className="chapter-editor">
          <div className="chapter-editor-tools">
            {getTime && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={appendCurrentTime} disabled={saving || importing}>
                <Icon name="plus" size={13} />
                현재 시각 추가
              </button>
            )}
            {hasSourceUrl && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={importFromSource} disabled={saving || importing}>
                {importing ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
                {importing ? "불러오는 중..." : "YouTube에서 불러오기"}
              </button>
            )}
          </div>
          <textarea
            className="input-field chapter-editor-input"
            rows={5}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            disabled={saving || importing}
            aria-label="챕터 목록 입력 (시간 곡명)"
            placeholder={"00:00 첫 번째 곡\n03:45 두 번째 곡\n07:20 세 번째 곡"}
          />
          <div className="chapter-editor-footer">
            <span className="chapter-editor-hint">
              {parsedPreview.length > 0
                ? `인식된 챕터 ${parsedPreview.length}개`
                : "유튜브 설명란/댓글 타임스탬프(00:00 곡명)를 그대로 붙여넣으세요."}
            </span>
            <div className="chapter-editor-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)} disabled={saving}>
                취소
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={saveDraft} disabled={saving || importing}>
                {saving ? "저장 중..." : "저장"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
