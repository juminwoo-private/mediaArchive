"use client";
import { useState } from "react";
import { useSession } from "@/app/providers";
import { formatFileSize } from "@/lib/format-file-size";
type Scan = { items: { path: string; name: string; bytes: number; status: string }[]; missing: { id: string; title: string; previousPath: string; candidates: string[] }[]; truncated: boolean };
export default function LocalImportTools() {
  const session = useSession(); const [folder, setFolder] = useState(""); const [scan, setScan] = useState<Scan | null>(null); const [selected, setSelected] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState("");
  if (session?.role !== "ADMIN") return null;
  const request = async (url: string, init?: RequestInit) => { const res = await fetch(url, init); const data = await res.json(); if (!res.ok) throw new Error(data.error || "작업 실패"); return data; };
  const run = async (work: () => Promise<void>) => { setBusy(true); setNotice(""); try { await work(); } catch (e) { setNotice(e instanceof Error ? e.message : "작업 실패"); } finally { setBusy(false); } };
  const preview = async () => { const data: Scan = await request(`/api/library/import?path=${encodeURIComponent(folder)}`); setScan(data); setSelected(new Set()); };
  const post = (body: unknown) => request("/api/library/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return <section className="card"><div className="card-header"><div><h2 className="card-title">기존 영상 폴더 가져오기·경로 복구</h2><p className="card-desc">설정한 미디어 폴더를 미리 읽고 확인한 파일만 등록합니다. 원본은 이동하지 않습니다.</p></div></div><div className="card-body stack">
    <form className="btn-group" onSubmit={e => { e.preventDefault(); void run(preview); }}><input className="input-field" aria-label="가져올 영상 폴더" placeholder="예: D:\Videos\Archive" value={folder} onChange={e => setFolder(e.target.value)} required /><button className="btn btn-secondary" disabled={busy}>폴더 미리보기</button></form>
    {notice && <p role="status">{notice}</p>}
    {scan && <>
      <p>{scan.items.length}개 파일{scan.truncated && " · 1,000개까지 표시했습니다. 하위 폴더를 나눠 읽어 주세요."}. 같은 크기의 항목은 중복 후보이며, 가져올 때 파일 내용(SHA-256)을 비교합니다.</p>
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setSelected(new Set(scan.items.filter(i => i.status !== "registered").slice(0, 50).map(i => i.path)))}>미등록 파일 최대 50개 선택</button>
      <ul className="stack" style={{ maxHeight: 320, overflow: "auto" }}>{scan.items.map(item => <li key={item.path}><label><input type="checkbox" disabled={busy || item.status === "registered"} checked={selected.has(item.path)} onChange={e => setSelected(old => { const next = new Set(old); if (e.target.checked) next.add(item.path); else next.delete(item.path); return next; })} /> {item.name} · {formatFileSize(item.bytes)} · {item.status === "registered" ? "등록됨" : item.status === "candidate" ? "중복 후보" : "새 파일"}</label></li>)}</ul>
      <button className="btn btn-primary" disabled={busy || !selected.size || selected.size > 50} onClick={() => void run(async () => { const result = await post({ action: "import", files: [...selected], confirm: true }); await preview(); setNotice(`등록 ${result.imported.length}개 · 내용 중복 ${result.duplicates.length}개 · 실패 ${result.errors.length}개${result.errors.length ? " · " + result.errors.map((e: { error: string }) => e.error).join(" / ") : ""}`); })}>{busy ? "내용 확인·등록 중…" : `선택한 ${selected.size}개 가져오기`}</button>
      {scan.missing.length > 0 && <><h3>파일을 찾지 못한 영상</h3><ul className="stack">{scan.missing.map(m => <li key={m.id}><strong>{m.title}</strong><p className="field-hint">{m.previousPath}</p>{m.candidates.map(candidate => <button key={candidate} className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(async () => { if (!window.confirm(`파일 이름과 크기가 일치합니다. 다음 파일로 연결할까요?\n${candidate}\n기존 경로가 사라져 내용 일치까지 확인한 것은 아닙니다.`)) return; await post({ action: "reconnect", id: m.id, path: candidate, confirm: true }); await preview(); setNotice("파일 경로를 복구했습니다. 계정·댓글·이어보기는 유지됩니다."); })}>이 파일로 연결: {candidate}</button>)}</li>)}</ul></>}
    </>}
  </div></section>;
}
