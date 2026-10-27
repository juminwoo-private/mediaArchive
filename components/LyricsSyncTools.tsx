"use client";

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/format-media";
import { parseLyrics, type ParsedLyrics } from "@/lib/lyrics";
import { suggestLyricsQuery, type LyricsSearchResult } from "@/lib/lyrics-search-shared";

export default function LyricsSyncTools({ title, lyrics, duration, onApply }: {
  title: string; lyrics: ParsedLyrics; duration?: number; onApply: (value: string) => void;
}) {
  const [query, setQuery] = useState(() => suggestLyricsQuery(title));
  const [results, setResults] = useState<LyricsSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const search = async () => {
    if (searching || !query.trim()) return;
    const controller = new AbortController(); requestRef.current = controller;
    setSearching(true); setError(""); setResults(null);
    try {
      const response = await fetch(`/api/lyrics/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !Array.isArray(data.results)) throw new Error(data?.error || "시간 가사를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.");
      setResults(data.results.filter((result: LyricsSearchResult) => result.timed && parseLyrics(result.lyrics).cues.length > 0));
    } catch (error) { if (!controller.signal.aborted) setError((error as Error).message); }
    finally { if (!controller.signal.aborted) setSearching(false); }
  };
  return <details className="lyrics-sync-tools" open={!lyrics.cues.length || undefined}>
    <summary>영상에 맞는 시간 가사 찾기</summary>
    <p className="field-hint">곡명·가수를 입력하면 LRCLIB에서 시간 정보가 있는 가사만 찾습니다. 검색어만 외부로 전송합니다. 같은 곡·같은 버전인지 확인하고 미리보기로 재생해 보세요.</p>
    <div className="lyrics-search-bar"><input className="input-field" aria-label="시간 가사 검색어" maxLength={200} value={query} disabled={searching} placeholder="곡명 · 가수" onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} />
      <button type="button" className="btn btn-secondary btn-sm" disabled={searching || !query.trim()} onClick={() => void search()}>{searching ? "검색 중..." : "시간 가사 검색"}</button></div>
    {error && <p className="text-danger" role="alert">{error}</p>}
    {results && <div className="lyrics-search-results" aria-label="시간 가사 검색 결과" aria-live="polite">
      {!results.length && <p className="field-hint">시간 가사를 찾지 못했습니다. 곡명·가수를 바꾸거나 영상의 노래로 자동 싱크를 만들어 주세요.</p>}
      {results.map(result => <div key={result.id} className="lyrics-search-result"><div className="lyrics-search-info"><strong>{result.title}</strong><span>{result.artist}{result.album && ` · ${result.album}`}</span>
        <span>시간 가사{result.duration > 0 && ` · ${formatDuration(result.duration)}`}{duration && result.duration > 0 && Math.abs(duration - result.duration) > 10 ? " · 영상과 길이 차이 있음" : ""}</span></div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onApply(result.lyrics); setResults(null); }}>{result.artist} · 미리보기</button></div>)}
    </div>}
  </details>;
}
