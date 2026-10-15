"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { MAX_LYRICS_LENGTH, MAX_LYRICS_OFFSET_MS, parseLyrics } from "@/lib/lyrics";
import { suggestLyricsQuery, type LyricsSearchResult } from "@/lib/lyrics-search-shared";
import { formatDuration } from "@/lib/format-media";

interface Props {
  title: string;
  value: string;
  offsetMs: number;
  onChange: (value: string) => void;
  onOffsetChange: (value: number) => void;
}

export default function LyricsEditor({ title, value, offsetMs, onChange, onOffsetChange }: Props) {
  const [fileError, setFileError] = useState("");
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState(() => suggestLyricsQuery(title));
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<LyricsSearchResult[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [imported, setImported] = useState("");
  const [previous, setPrevious] = useState<{ lyrics: string; offsetMs: number } | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const preview = useMemo(() => {
    try { return { parsed: parseLyrics(value), error: "" }; }
    catch (error) { return { parsed: null, error: (error as Error).message }; }
  }, [value]);

  const search = async () => {
    if (searching || !query.trim()) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSearching(true);
    setSearchError("");
    setResults(null);
    try {
      const response = await fetch(`/api/lyrics/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
      if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error("가사를 검색하지 못했습니다. 잠시 후 다시 검색해 주세요.");
      const data = await response.json();
      if (!response.ok) throw new Error(`${data.error || "가사를 검색하지 못했습니다."}${data.retryAfter ? ` ${data.retryAfter}초 후 다시 시도해 주세요.` : ""}`);
      setResults(data.results);
    } catch (error) {
      if (!controller.signal.aborted) setSearchError((error as Error).message);
    } finally { if (!controller.signal.aborted) setSearching(false); }
  };

  const selectLyrics = (result: LyricsSearchResult) => {
    setPrevious({ lyrics: value, offsetMs });
    onChange(result.lyrics);
    onOffsetChange(0);
    setFileError("");
    setImported(`${result.artist} · ${result.title} 가사를 가져왔습니다. 아래 저장 버튼을 눌러 반영하세요.`);
  };

  const importFile = async (file: File) => {
    setFileError("");
    if (!/\.(txt|lrc|vtt)$/i.test(file.name)) { setFileError("TXT, LRC, VTT 파일을 선택해 주세요."); return; }
    if (file.size > MAX_LYRICS_LENGTH * 3) { setFileError("파일이 너무 큽니다. 가사는 100,000자 이하로 입력해 주세요."); return; }
    setImporting(true);
    try {
      const text = await file.text();
      if (text.includes("\uFFFD")) throw new Error("글자가 깨져 있습니다. 파일을 UTF-8 형식으로 저장한 뒤 다시 불러와 주세요.");
      const parsed = parseLyrics(text);
      if (/\.vtt$/i.test(file.name) && parsed.format !== "vtt") throw new Error("VTT 파일은 WEBVTT 헤더와 시간표시가 필요합니다.");
      if (/\.lrc$/i.test(file.name) && parsed.format !== "lrc") throw new Error("LRC 파일에서 [분:초] 시간표시를 찾지 못했습니다.");
      onChange(text);
    } catch (error) { setFileError((error as Error).message); }
    finally { setImporting(false); }
  };

  return (
    <section className="card" aria-labelledby="edit-lyrics-title">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="edit-lyrics-title"><Icon name="captions" size={18} /> 가사</h2>
          <p className="card-desc">직접 입력하거나 UTF-8 가사 파일을 불러옵니다. 시간을 넣으면 재생 중 해당 줄을 표시합니다.</p>
        </div>
      </div>
      <div className="card-body">
        <div className="field">
          <label className="field-label" htmlFor="edit-lyrics-query">가사 자동 검색 <span className="field-optional">곡명 · 가수</span></label>
          <div className="lyrics-search-bar">
            <input id="edit-lyrics-query" className="input-field" value={query} maxLength={200} disabled={searching} placeholder="예: 아이유 밤편지"
              onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
            <button type="button" className="btn btn-primary" disabled={searching || !query.trim()} onClick={() => void search()}>{searching ? "검색 중..." : "가사 검색"}</button>
            <button type="button" className="btn btn-ghost" disabled={searching} onClick={() => setQuery(suggestLyricsQuery(title))}>제목에서 채우기</button>
          </div>
          <p className="field-hint">영상 제목을 바탕으로 검색어를 제안합니다. 결과가 없으면 곡명·가수만 남겨 다시 검색하세요. 검색어는 <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a>로 전송됩니다.</p>
          {searchError && <p className="text-danger" role="alert">{searchError}</p>}
          {results && <div className="lyrics-search-results" aria-label="가사 검색 결과" aria-live="polite">
            {results.length === 0 ? <p className="field-hint">가사를 찾지 못했습니다. 곡명·가수를 바꿔 검색하거나 파일·텍스트로 등록해 주세요.</p> : <>
              <p className="field-hint">검색 결과 {results.length}개 · 시간 가사 우선</p>
              {results.map(result => <div className="lyrics-search-result" key={result.id}>
                <div className="lyrics-search-info"><strong>{result.title}</strong><span>{result.artist}{result.album ? ` · ${result.album}` : ""}</span><span>{result.timed ? "시간 가사" : "일반 가사"}{result.duration ? ` · ${formatDuration(result.duration)}` : ""}</span></div>
                <button type="button" className="btn btn-secondary btn-sm" disabled={importing} aria-label={`${result.artist} ${result.title} 가사 가져오기`} onClick={() => selectLyrics(result)}>가져오기</button>
              </div>)}
            </>}
          </div>}
          {imported && <div className="lyrics-search-notice" role="status"><p className="field-hint">{imported}</p>{previous && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(previous.lyrics); onOffsetChange(previous.offsetMs); setPrevious(null); setImported(""); }}>가져오기 되돌리기</button>}</div>}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="edit-lyrics-file">파일 가져오기 <span className="field-optional">TXT · LRC · VTT</span></label>
          <input id="edit-lyrics-file" type="file" className="input-field" accept=".txt,.lrc,.vtt" disabled={importing} onChange={e => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = "";
          }} />
          <p className="field-hint">불러온 내용은 아래에서 수정할 수 있습니다. 페이지의 저장 버튼을 눌러야 반영됩니다.</p>
          {fileError && <p className="text-danger" role="alert">{fileError}</p>}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="edit-lyrics">가사 내용</label>
          <textarea id="edit-lyrics" className="input-field lyrics-editor-text" rows={10} value={value} maxLength={MAX_LYRICS_LENGTH} spellCheck={false}
            onChange={e => onChange(e.target.value)} aria-describedby="edit-lyrics-help"
            placeholder={"시간 없는 가사를 입력하거나\n[00:12.50] 첫 번째 가사\n[00:18.00] 다음 가사"} />
          <p className="field-hint" id="edit-lyrics-help">시간 형식: [분:초.소수점] 가사. 같은 형식으로 줄별 시간을 수정할 수 있습니다. 내용을 비우고 저장하면 가사를 삭제합니다.</p>
          {preview.error ? <p className="text-danger" role="alert">{preview.error}</p> : value.trim() && (
            <p className="field-hint">{preview.parsed?.cues.length ? `시간 가사 ${preview.parsed.cues.length}줄 · ${preview.parsed.format.toUpperCase()}` : "일반 가사 · 전체 텍스트로 표시됩니다"}</p>
          )}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="edit-lyrics-offset">가사 시간 조절 (초)</label>
          <input id="edit-lyrics-offset" type="number" className="input-field lyrics-offset-input" step="0.5"
            min={-MAX_LYRICS_OFFSET_MS / 1000} max={MAX_LYRICS_OFFSET_MS / 1000} value={offsetMs / 1000}
            onChange={e => onOffsetChange(Math.round(Number(e.target.value) * 1000))} />
          <p className="field-hint">양수는 가사를 늦게, 음수는 일찍 표시합니다. 예: 영상 앞에 인트로가 10초 있으면 +10초.</p>
        </div>
      </div>
    </section>
  );
}
