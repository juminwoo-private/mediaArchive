"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Icon from "@/components/Icon";
import { formatDuration } from "@/lib/format-media";
import type { PlaylistEntry } from "@/components/PlaylistEditor";

type Results = { items: PlaylistEntry[]; total: number; page: number; pageSize: number };

export default function PlaylistAddMedia({ playlistId, items, busy, setBusy, onAdded, onClose }: {
  playlistId: string; items: PlaylistEntry[]; busy: boolean; setBusy: (busy: boolean) => void;
  onAdded: (items: PlaylistEntry[]) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [selected, setSelected] = useState<Record<string, PlaylistEntry>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const existing = new Set(items.map(item => item.id));
  const selectedItems = Object.values(selected).filter(item => !existing.has(item.id));

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const params = new URLSearchParams({ q: query, page: String(page) });
        const response = await fetch(`/api/playlists/${encodeURIComponent(playlistId)}/candidates?${params}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "보관함을 불러오지 못했습니다.");
        if (!controller.signal.aborted) setResults(data);
      } catch (err) {
        if (!controller.signal.aborted) { setResults(null); setError(err instanceof Error ? err.message : "보관함을 불러오지 못했습니다."); }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [playlistId, query, page]);

  const add = async () => {
    if (!selectedItems.length || busy) return;
    setBusy(true); setError(""); setMessage("");
    const completed: PlaylistEntry[] = [];
    let added = 0;
    for (const item of selectedItems) {
      try {
        const response = await fetch(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaId: item.id }),
        });
        const data = await response.json();
        if (!response.ok) continue;
        completed.push(item);
        added += data.added;
      } catch { /* 실패 항목은 선택 상태로 남겨 재시도할 수 있다. */ }
    }
    onAdded(completed);
    setSelected(previous => {
      const next = { ...previous };
      for (const item of completed) delete next[item.id];
      return next;
    });
    const failed = selectedItems.length - completed.length;
    setMessage(`${added}개를 추가했습니다.${completed.length > added ? ` 이미 담긴 ${completed.length - added}개는 건너뛰었습니다.` : ""}`);
    if (failed) setError(`${failed}개를 추가하지 못했습니다. 선택 항목을 확인한 후 다시 시도해 주세요.`);
    setBusy(false);
  };

  return <section className="card playlist-add-media" id="playlist-add-media" aria-labelledby="playlist-add-title">
    <div className="playlist-add-heading"><div><h2 className="card-title" id="playlist-add-title">보관함에서 곡·영상 추가</h2><p className="card-desc">제목이나 인물 이름으로 찾아 여러 항목을 선택할 수 있습니다.</p></div><button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={busy}>닫기</button></div>
    <label className="field"><span className="field-label">보관함 검색</span><input className="input-field" type="search" value={query} disabled={busy} onChange={event => { setQuery(event.target.value); setPage(1); setLoading(true); }} placeholder="제목, 인물, 태그 검색" autoFocus /></label>
    <p className="playlist-add-status" role="status" aria-live="polite">{loading ? "보관함을 불러오는 중…" : results ? `${results.total}개 검색 결과 · ${selectedItems.length}개 선택` : ""}</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    {message && <p className="playlist-add-status" role="status">{message}</p>}
    {!loading && results && (results.items.length ? <ul className="playlist-add-results" aria-label="보관함 검색 결과">
      {results.items.map(item => {
        const included = existing.has(item.id);
        return <li key={item.id}><label className="playlist-add-item">
          <input type="checkbox" checked={included || Boolean(selected[item.id])} disabled={included || busy} onChange={event => { const checked = event.target.checked; setSelected(previous => { const next = { ...previous }; if (checked) next[item.id] = item; else delete next[item.id]; return next; }); }} />
          <span className="playlist-item-thumb">{item.thumb ? <Image src={item.thumb} alt="" fill unoptimized /> : <span className="thumb-placeholder"><Icon name="film" size={18} /></span>}</span>
          <span className="playlist-item-text"><span className="playlist-add-title">{item.title}</span><span className="playlist-item-meta">{[item.personName, formatDuration(item.durationSec)].filter(Boolean).join(" · ")}</span></span>
          {included && <span className="playlist-add-included">담긴 항목</span>}
        </label></li>;
      })}
    </ul> : <p className="playlist-add-status">검색 결과가 없습니다. 다른 검색어로 찾아보세요.</p>)}
    {results && results.total > results.pageSize && <div className="playlist-add-pagination"><button type="button" className="btn btn-secondary btn-sm" disabled={busy || loading || results.page <= 1} onClick={() => { setLoading(true); setPage(results.page - 1); }}>이전</button><span>{results.page} / {Math.ceil(results.total / results.pageSize)}</span><button type="button" className="btn btn-secondary btn-sm" disabled={busy || loading || results.page >= Math.ceil(results.total / results.pageSize)} onClick={() => { setLoading(true); setPage(results.page + 1); }}>다음</button></div>}
    <div className="playlist-add-footer"><span>{selectedItems.length}개 선택</span><button type="button" className="btn btn-primary" onClick={add} disabled={busy || !selectedItems.length}>{busy ? "추가 중…" : "선택한 곡·영상 추가"}</button></div>
  </section>;
}
