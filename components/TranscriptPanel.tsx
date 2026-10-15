"use client";
import { useState } from "react";
import { formatDuration } from "@/lib/format-media";

type Cue = { id: number; start: number; end: number; text: string; ko?: string; status?: string };
type Info = { cues: Cue[]; glossary: { source: string; target: string }[]; canEdit: boolean };
export default function TranscriptPanel({ mediaId, currentTime, onSeek, onChanged }: { mediaId: string; currentTime: number; onSeek: (sec: number) => void; onChanged: () => void }) {
  const [info, setInfo] = useState<Info | null>(null); const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false); const [filter, setFilter] = useState(""); const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set()); const [glossary, setGlossary] = useState("");
  const base = `/api/media/${mediaId}`;
  const request = async (url: string, init?: RequestInit) => { const res = await fetch(url, init); const data = await res.json(); if (!res.ok) throw new Error(data.error || "자막을 읽지 못했습니다"); return data; };
  const load = async () => { const data: Info = await request(`${base}/transcript`); setInfo(data); setGlossary(data.glossary.map(x => `${x.source}=${x.target}`).join("\n")); };
  const run = async (work: () => Promise<void>) => { setBusy(true); setNotice(""); try { await work(); } catch (error) { setNotice(error instanceof Error ? error.message : "작업 실패"); } finally { setBusy(false); } };
  const patch = (body: unknown) => request(`${base}/transcript`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const cues = (info?.cues || []).filter(c => !filter || `${c.text} ${c.ko || ""}`.toLowerCase().includes(filter.toLowerCase()));
  return <details className="card" onToggle={event => { if (event.currentTarget.open && !info) void run(load); }}>
    <summary className="card-header" style={{ cursor: "pointer" }}>자막 원문·번역 검수</summary>
    <div className="card-body stack">
      {notice && <p role="status">{notice}</p>}
      {info && <>
        <div className="btn-group"><input className="input-field" type="search" placeholder="이 영상의 자막 찾기" aria-label="자막 찾기" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }} /><button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(load)}>새로고침</button><button className="btn btn-secondary btn-sm" onClick={() => { setFilter(""); setPage(Math.max(0, Math.floor(Math.max(0, info.cues.findIndex(c => c.end >= currentTime)) / 30))); }}>현재 재생 위치</button></div>
        <p className="field-hint">원문과 번역을 대조하고 시각을 누르면 장면으로 이동합니다. 수동으로 저장한 자막은 자동 번역이 덮어쓰지 않습니다.</p>
        {cues.length === 0 ? <p>표시할 자막이 없습니다. 번역 자막을 만든 뒤 새로고침하세요. 용어집은 먼저 저장할 수 있습니다.</p> : <ol className="stack" style={{ paddingLeft: 20 }}>{cues.slice(page * 30, (page + 1) * 30).map(cue => <li key={cue.id} className="stack" style={{ paddingBottom: 14, borderBottom: "1px solid var(--border-color, currentColor)" }}>
          <div className="btn-group">{info.canEdit && <input type="checkbox" aria-label={`${formatDuration(cue.start)} 자막 선택`} checked={selected.has(cue.id)} onChange={e => setSelected(old => { const next = new Set(old); if (e.target.checked) next.add(cue.id); else next.delete(cue.id); return next; })} />}<button className="btn btn-ghost btn-sm" onClick={() => onSeek(cue.start)}>{formatDuration(cue.start)}</button><span>{cue.status === "manual" ? "수동 수정" : cue.status === "failed" ? "번역 재시도 필요" : cue.ko === undefined ? "번역 대기" : "자동 번역"}</span></div>
          <p lang="und">{cue.text}</p>
          {info.canEdit ? <>
            <textarea className="input-field" rows={2} aria-label={`${formatDuration(cue.start)} 한국어 자막`} maxLength={1000} value={cue.ko || ""} onChange={e => setInfo(old => old ? { ...old, cues: old.cues.map(c => c.id === cue.id ? { ...c, ko: e.target.value } : c) } : old)} />
            <div className="form-grid-2"><label>시작(초)<input className="input-field" type="number" min={0} step={0.01} value={cue.start} onChange={e => setInfo(old => old ? { ...old, cues: old.cues.map(c => c.id === cue.id ? { ...c, start: Number(e.target.value) } : c) } : old)} /></label><label>종료(초)<input className="input-field" type="number" min={0} step={0.01} value={cue.end} onChange={e => setInfo(old => old ? { ...old, cues: old.cues.map(c => c.id === cue.id ? { ...c, end: Number(e.target.value) } : c) } : old)} /></label></div>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(async () => { await patch({ cue: { id: cue.id, ko: cue.ko || "", start: cue.start, end: cue.end } }); setInfo(old => old ? { ...old, cues: old.cues.map(c => c.id === cue.id ? { ...c, status: "manual" } : c) } : old); setNotice("자막을 저장했습니다."); onChanged(); })}>이 줄 저장</button>
          </> : <p>{cue.ko || "번역 대기 중"}</p>}
        </li>)}</ol>}
        {cues.length > 30 && <div className="btn-group"><button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>이전</button><span>{page + 1}/{Math.ceil(cues.length / 30)}</span><button className="btn btn-secondary btn-sm" disabled={(page + 1) * 30 >= cues.length} onClick={() => setPage(p => p + 1)}>다음</button></div>}
        {info.canEdit && <>
          <button className="btn btn-secondary" disabled={busy || selected.size === 0 || selected.size > 150} onClick={() => void run(async () => { if (!window.confirm("선택한 자막을 다시 번역할까요? 선택한 줄의 수동 수정도 교체됩니다.")) return; await request(`${base}/auto-subtitles`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSec: currentTime, cueIds: [...selected] }) }); setNotice("선택한 줄을 번역 대기열에 넣었습니다. 완료 후 새로고침하세요."); onChanged(); })}>선택한 {selected.size}줄 다시 번역</button>
          <label className="field"><span className="field-label">이 영상의 인물명·곡명 용어집</span><textarea className="input-field" rows={4} value={glossary} placeholder={"원문=한국어 표기\nKarina=카리나"} onChange={e => setGlossary(e.target.value)} /></label>
          <button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { const pairs = glossary.split("\n").filter(l => l.trim()).map(line => { const index = line.indexOf("="); if (index < 1) throw new Error("용어집은 원문=한국어 형식으로 입력하세요"); return { source: line.slice(0, index).trim(), target: line.slice(index + 1).trim() }; }); await patch({ glossary: pairs }); setNotice("용어집을 저장했습니다. 다음 번역부터 적용됩니다."); })}>용어집 저장</button>
        </>}
      </>}
    </div>
  </details>;
}
