"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatDuration } from "@/lib/format-media";
import Icon from "@/components/Icon";
type Results = { results: { mediaId: string; title: string; startSec: number; original: string; translation: string }[]; total: number; page: number; pageSize: number };
export default function SubtitleSearch({ compact = false, home = false, onOpen }: { compact?: boolean; home?: boolean; onOpen?: () => void }) {
  const [query, setQuery] = useState(""); const [data, setData] = useState<Results | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (detailsRef.current && !detailsRef.current.contains(e.target as Node)) {
        detailsRef.current.open = false;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && detailsRef.current?.open) {
        detailsRef.current.open = false;
        detailsRef.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const search = async (page = 0) => { setBusy(true); setError(""); try { const res = await fetch(`/api/library/subtitle-search?q=${encodeURIComponent(query)}&page=${page}`, { cache: "no-store" }); const result = await res.json(); if (!res.ok) throw new Error(result.error); setData(result); } catch (e) { setError(e instanceof Error ? e.message : "검색 실패"); } finally { setBusy(false); } };
  return (
    <details
      ref={detailsRef}
      className={compact ? "library-subtitle-search" : "card"}
      onToggle={e => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open) onOpen?.();
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label="대사로 장면 찾기" title="대사로 장면 찾기" className={compact ? "btn btn-secondary" : "card-header"} style={{ cursor: "pointer" }}>
        {compact && <Icon name="captions" size={16} />}
        <span className="subtitle-tool-label">대사로 장면 찾기</span>
        {home && <span className="home-tool-short" aria-hidden="true">대사</span>}
      </summary>
      <div className={compact ? "card card-body stack library-subtitle-panel" : "card-body stack"}>
        <p>기존 자막과 자동 번역의 원문·한국어에서 찾습니다. 결과를 누르면 그 시각부터 재생합니다.</p>
        <form className="btn-group subtitle-search-form" onSubmit={e => { e.preventDefault(); void search(); }}>
          <input type="search" className="input-field" aria-label="검색할 대사" minLength={2} maxLength={120}
            required placeholder="기억나는 대사나 번역 문장" value={query} onChange={e => setQuery(e.target.value)} />
          <button className="btn btn-secondary" disabled={busy}>{busy ? "찾는 중…" : "자막 검색"}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {data && <>
          <p role="status">{data.total}개 장면</p>
          <ul className="stack">{data.results.map((r, i) => <li key={`${r.mediaId}-${r.startSec}-${i}`}>
            <Link href={`/play/${r.mediaId}?t=${r.startSec}`}>{r.title} · {formatDuration(r.startSec)}</Link>
            <p>{r.translation || r.original}</p>
            {r.translation && <p className="field-hint">{r.original}</p>}
          </li>)}</ul>
          {data.total > data.pageSize && <div className="btn-group">
            <button className="btn btn-secondary btn-sm" disabled={busy || data.page === 0} onClick={() => void search(data.page - 1)}>이전</button>
            <span>{data.page + 1}/{Math.ceil(data.total / data.pageSize)}</span>
            <button className="btn btn-secondary btn-sm" disabled={busy || (data.page + 1) * data.pageSize >= data.total} onClick={() => void search(data.page + 1)}>다음</button>
          </div>}
        </>}
      </div>
    </details>
  );
}
