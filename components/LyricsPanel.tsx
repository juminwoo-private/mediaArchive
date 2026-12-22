"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import LyricsSyncTools from "@/components/LyricsSyncTools";
import LyricsAutoSync from "@/components/LyricsAutoSync";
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
  canAutoSync?: boolean;
  onOffsetChange: (value: number) => void;
  onSeek: (seconds: number) => void;
  title: string;
  duration?: number;
  dirty: boolean;
  onLyricsChange: (value: string) => void;
  onLyricsSaved: (value: string) => void;
  onRevert: () => void;
}

export default function LyricsPanel({ mediaId, lyrics, activeIndex, offsetMs, savedOffsetMs, canEdit, canAutoSync = true, onOffsetSaved, onOffsetChange, onSeek, title, duration, dirty, onLyricsChange, onLyricsSaved, onRevert }: Props) {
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

  const save = async (includeLyrics = false) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/media/${mediaId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lyricsOffsetMs: offsetMs, ...(includeLyrics ? { lyrics: lyrics.text } : {}) }) });
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || "가사 시간을 저장하지 못했습니다."); }
      onOffsetSaved(offsetMs);
      if (includeLyrics) onLyricsSaved(lyrics.text);
      toast(includeLyrics ? "시간 가사를 저장했습니다. 다음 재생에도 적용됩니다." : "이 영상의 가사 시간을 저장했습니다.", "success");
    } catch (error) { toast((error as Error).message, "error"); }
    finally { setSaving(false); }
  };

  return (
    <section className="card lyrics-panel" id="player-lyrics" aria-labelledby="player-lyrics-title">
      <div className="card-header">
        <h2 className="card-title" id="player-lyrics-title"><Icon name="captions" size={18} /> 가사</h2>
        <div className="lyrics-panel-actions">
          {timed && <button type="button" className="btn btn-ghost btn-sm" aria-pressed={follow} onClick={() => setFollow(v => !v)}>자동 스크롤 {follow ? "켬" : "끔"}</button>}
          {timed && (dirty || offsetMs !== savedOffsetMs ? <button type="button" className="btn btn-ghost btn-sm" disabled title="가사와 시간 조정을 저장한 뒤 내려받으세요"><Icon name="download" size={14} />시간 가사 저장 (VTT)</button> : <a className="btn btn-ghost btn-sm" href={`/api/media/${encodeURIComponent(mediaId)}/lyrics/export`} title="저장된 시간 가사와 시간 조정을 VTT 파일로 내려받습니다"><Icon name="download" size={14} />시간 가사 저장 (VTT)</a>)}
          {canEdit && <Link href={`/edit/${mediaId}#edit-lyrics-title`} className="btn btn-secondary btn-sm"><Icon name="pencil" size={14} />가사 수정</Link>}
        </div>
      </div>
      {timed && (dirty || offsetMs !== savedOffsetMs) && <p className="field-hint">시간 가사를 내보내려면 변경한 가사와 시간 조정을 먼저 저장해 주세요.</p>}
      {!timed && <p className="lyrics-timing-notice">이 가사는 시간 정보가 없어 영상 위에 표시하지 않습니다. 시간 가사를 적용하면 재생 시점에 해당하는 줄만 나옵니다.</p>}
      {canEdit && dirty && <div className="lyrics-preview-notice" role="status"><span>시간 가사 미리보기 중 · 아직 저장하지 않았습니다.</span><div className="lyrics-panel-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => save(true)}>{saving ? "저장 중..." : "시간 가사 저장"}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={onRevert}>미리보기 취소</button>
      </div></div>}
      {timed ? (
        <div className="lyrics-lines" ref={listRef} aria-label="시간 가사">
          {lyrics.cues.map((cue, index) => (
            <button type="button" key={index} className={`lyrics-line${activeIndex === index ? " is-active" : ""}`} aria-current={activeIndex === index ? "true" : undefined}
              onClick={() => onSeek(Math.max(0, cue.start + offsetMs / 1000))}>
              <span className="lyrics-line-time">{formatDuration(Math.max(0, cue.start + offsetMs / 1000))}</span>
              <span className="lyrics-line-text">{cue.text || "간주"}{cue.estimated && <span className="lyrics-estimate-tag">추정</span>}</span>
            </button>
          ))}
        </div>
      ) : lyrics.text && <div className="card-body lyrics-plain">{lyrics.text}</div>}
      {/* 가사부터 보이게 도구는 접어 둔다. 등록된 가사가 없으면 찾기가 먼저라 펼친다 */}
      {(canEdit || timed) && <details className="lyrics-tools" open={!lyrics.text || undefined}>
        <summary>가사 시간 맞추기</summary>
        {timed && <div className="lyrics-sync">
          <span>가사 표시 시간 <strong>{offsetMs > 0 ? "+" : ""}{(offsetMs / 1000).toFixed(1)}초</strong></span>
          <div className="lyrics-panel-actions">
            <button type="button" className="btn btn-secondary btn-sm" disabled={saving || offsetMs <= -MAX_LYRICS_OFFSET_MS} onClick={() => onOffsetChange(Math.max(-MAX_LYRICS_OFFSET_MS, offsetMs - 500))}>0.5초 일찍</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={saving || offsetMs >= MAX_LYRICS_OFFSET_MS} onClick={() => onOffsetChange(Math.min(MAX_LYRICS_OFFSET_MS, offsetMs + 500))}>0.5초 늦게</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={saving || offsetMs === 0} onClick={() => onOffsetChange(0)}>초기화</button>
            {canEdit && <button type="button" className="btn btn-primary btn-sm" disabled={saving || dirty || offsetMs === savedOffsetMs} onClick={() => save()}>{saving ? "저장 중..." : "싱크 저장"}</button>}
          </div>
          <p className="field-hint">가사 줄을 클릭하면 해당 위치로 이동합니다.{!canEdit && " 시간 조절은 이번 재생에만 적용됩니다."}</p>
        </div>}
        {canEdit && <fieldset className="lyrics-sync-editor" disabled={saving}>{canAutoSync && <LyricsAutoSync mediaId={mediaId} lyrics={lyrics} onApply={onLyricsChange} />}<LyricsSyncTools title={title} lyrics={lyrics} duration={duration} onApply={onLyricsChange} /></fieldset>}
      </details>}
    </section>
  );
}
