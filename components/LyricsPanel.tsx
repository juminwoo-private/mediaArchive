"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import { MAX_LYRICS_OFFSET_MS, type ParsedLyrics } from "@/lib/lyrics";

interface Props {
  mediaId: string;
  lyrics: ParsedLyrics;
  activeIndex: number;
  offsetMs: number;
  savedOffsetMs: number;
  onOffsetSaved: (value: number) => void;
  canEdit: boolean;
  onOffsetChange: (value: number) => void;
  onSeek: (seconds: number) => void;
}

export default function LyricsPanel({ mediaId, lyrics, activeIndex, offsetMs, savedOffsetMs, canEdit, onOffsetSaved, onOffsetChange, onSeek }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [follow, setFollow] = useState(true);
  const [saving, setSaving] = useState(false);
  const timed = lyrics.cues.length > 0;

  useEffect(() => {
    if (!follow || activeIndex < 0) return;
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (list && active) list.scrollTo({ top: active.offsetTop - (list.clientHeight - active.clientHeight) / 2, behavior: "smooth" });
  }, [activeIndex, follow]);

  const saveOffset = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/media/${mediaId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lyricsOffsetMs: offsetMs }) });
      if (!res.ok) { const data = await res.json(); throw new Error(data.error || "가사 시간을 저장하지 못했습니다."); }
      onOffsetSaved(offsetMs);
      toast("이 영상의 가사 시간을 저장했습니다.", "success");
    } catch (error) { toast((error as Error).message, "error"); }
    finally { setSaving(false); }
  };

  return (
    <section className="card lyrics-panel" id="player-lyrics" aria-labelledby="player-lyrics-title">
      <div className="card-header">
        <h2 className="card-title" id="player-lyrics-title"><Icon name="captions" size={18} /> 가사</h2>
        <div className="lyrics-panel-actions">
          {timed && <button type="button" className="btn btn-ghost btn-sm" aria-pressed={follow} onClick={() => setFollow(v => !v)}>자동 스크롤 {follow ? "켬" : "끔"}</button>}
          {canEdit && <Link href={`/edit/${mediaId}#edit-lyrics-title`} className="btn btn-secondary btn-sm"><Icon name="pencil" size={14} />가사 수정</Link>}
        </div>
      </div>
      {timed ? (
        <>
          <div className="lyrics-sync">
            <span>가사 표시 시간 <strong>{offsetMs > 0 ? "+" : ""}{(offsetMs / 1000).toFixed(1)}초</strong></span>
            <div className="lyrics-panel-actions">
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving || offsetMs <= -MAX_LYRICS_OFFSET_MS} onClick={() => onOffsetChange(Math.max(-MAX_LYRICS_OFFSET_MS, offsetMs - 500))}>0.5초 일찍</button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving || offsetMs >= MAX_LYRICS_OFFSET_MS} onClick={() => onOffsetChange(Math.min(MAX_LYRICS_OFFSET_MS, offsetMs + 500))}>0.5초 늦게</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={saving || offsetMs === 0} onClick={() => onOffsetChange(0)}>초기화</button>
              {canEdit && <button type="button" className="btn btn-primary btn-sm" disabled={saving || offsetMs === savedOffsetMs} onClick={saveOffset}>{saving ? "저장 중..." : "싱크 저장"}</button>}
            </div>
            <p className="field-hint">가사 줄을 클릭하면 해당 위치로 이동합니다.{!canEdit && " 시간 조절은 이번 재생에만 적용됩니다."}</p>
          </div>
          <div className="lyrics-lines" ref={listRef} aria-label="시간 가사">
            {lyrics.cues.map((cue, index) => (
              <button type="button" key={index} className={`lyrics-line${activeIndex === index ? " is-active" : ""}`} aria-current={activeIndex === index ? "true" : undefined}
                onClick={() => onSeek(Math.max(0, cue.start + offsetMs / 1000))}>
                <span className="lyrics-line-time">{formatDuration(Math.max(0, cue.start + offsetMs / 1000))}</span>
                <span className="lyrics-line-text">{cue.text || "간주"}</span>
              </button>
            ))}
          </div>
        </>
      ) : <div className="card-body lyrics-plain">{lyrics.text}</div>}
    </section>
  );
}
