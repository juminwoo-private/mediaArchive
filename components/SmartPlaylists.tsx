"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import { EMPTY_FILTER, parseLibraryFilter, RESOLUTION_FILTERS, SORT_OPTIONS, SOURCE_FILTERS, toLibraryQuery, type LibraryFilter } from "@/lib/media-filter";

/** 목록 표시는 PlaylistLibrary가 맡고, 조건 입력은 필요할 때만 펼친다. */
export default function SmartPlaylists({ editing, existingNames = [], onCreated, onCancel }: { editing?: { id: string; name: string; query: string } | null; existingNames?: string[]; onCreated: (id: string) => void; onCancel: () => void }) {
  const [initial] = useState(() => editing ? parseLibraryFilter(Object.fromEntries(new URLSearchParams(editing.query))) : { ...EMPTY_FILTER, watched: "unwatched" as const });
  const [name, setName] = useState(editing?.name ?? "");
  const [q, setQ] = useState(initial.q);
  const [person, setPerson] = useState(initial.person);
  const [days, setDays] = useState(initial.days ?? 0);
  const [watched, setWatched] = useState<LibraryFilter["watched"]>(initial.watched);
  const [tag, setTag] = useState(initial.tag);
  const [fav, setFav] = useState(initial.fav);
  const [res, setRes] = useState(initial.res);
  const [source, setSource] = useState<LibraryFilter["source"]>(initial.source);
  const [sort, setSort] = useState(initial.sort);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setError("");
    try {
      if (!editing && existingNames.includes(name.trim())) throw new Error("같은 이름의 스마트 목록이 있습니다. 카드의 수정 버튼을 사용하거나 다른 이름을 입력해 주세요.");
      const query = toLibraryQuery({ q: q.trim(), person: person.trim(), days, watched, tag: tag.trim(), fav, res, source, sort });
      if (query.length > 2000) throw new Error("저장 조건이 너무 깁니다. 인물 이름과 검색어를 줄여 주세요.");
      const response = await fetch("/api/library/views", { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(editing ? { id: editing.id } : {}), name: name.trim(), query }) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "스마트 재생목록을 저장하지 못했습니다. 다시 시도해 주세요.");
      const saved = data.views.find((view: { name: string }) => view.name === name.trim());
      onCreated(saved?.id ?? "");
    } catch (error) { setError(error instanceof Error ? error.message : "저장하지 못했습니다."); }
    finally { setBusy(false); }
  };
  return <section className="card playlist-creator" id="playlist-creator" aria-labelledby="smart-create-title">
    <div className="card-header"><div><h2 className="card-title" id="smart-create-title"><Icon name="slidersHorizontal" size={18} />{editing ? "스마트 재생목록 수정" : "스마트 재생목록 만들기"}</h2><p className="card-desc" id="smart-create-hint">저장한 조건에 맞는 영상을 자동으로 모읍니다. 새 영상과 시청 기록이 바뀌면 목록도 업데이트됩니다.</p></div></div>
    <form className="card-body stack" aria-describedby="smart-create-hint" onSubmit={event => { event.preventDefault(); void create(); }}>
      <fieldset className="stack" disabled={busy}>
        <label className="field"><span className="field-label">목록 이름</span><input className="input-field" maxLength={60} required autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="예: 카리나 최근 미시청 영상" /></label>
        <div className="form-grid-2">
          <label className="field"><span className="field-label">인물 이름</span><input className="input-field" value={person} maxLength={200} onChange={event => setPerson(event.target.value)} placeholder="비워 두면 모든 인물" /></label>
          <label className="field"><span className="field-label">제목·태그·메모 조건</span><input className="input-field" value={q} maxLength={1000} onChange={event => setQ(event.target.value)} placeholder="예: 콘서트 라이브" /></label>
          <label className="field"><span className="field-label">시청 상태</span><select className="input-field" value={watched} onChange={event => setWatched(event.target.value as LibraryFilter["watched"])}><option value="">전체 영상</option><option value="unwatched">안 본 영상</option><option value="watching">보는 중</option><option value="watched">다 본 영상</option></select></label>
          <label className="field"><span className="field-label">최근 추가 기간</span><select className="input-field" value={days} onChange={event => setDays(Number(event.target.value))}><option value={0}>전체 기간</option><option value={7}>최근 7일</option><option value={30}>최근 30일</option><option value={90}>최근 90일</option>{days > 0 && ![7, 30, 90].includes(days) && <option value={days}>최근 {days}일</option>}</select></label>
        </div>
        <details open={Boolean(initial.tag || initial.fav || initial.res || initial.source || initial.sort !== EMPTY_FILTER.sort)}><summary>추가 조건 · 태그·즐겨찾기·화질·저장 방식·정렬</summary><div className="form-grid-2 playlist-advanced-fields">
          <label className="field"><span className="field-label">태그 이름</span><input className="input-field" value={tag} maxLength={200} onChange={event => setTag(event.target.value)} /></label>
          <label className="field"><span className="field-label">화질</span><select className="input-field" value={res} onChange={event => setRes(event.target.value as LibraryFilter["res"])}><option value="">전체 화질</option>{RESOLUTION_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          <label className="field"><span className="field-label">저장 방식</span><select className="input-field" value={source} onChange={event => setSource(event.target.value as LibraryFilter["source"])}><option value="">전체 방식</option>{SOURCE_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          <label className="field"><span className="field-label">재생 순서</span><select className="input-field" value={sort} onChange={event => setSort(event.target.value as LibraryFilter["sort"])}>{SORT_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          <label className="playlist-favorite-condition"><input type="checkbox" checked={fav} onChange={event => setFav(event.target.checked)} />즐겨찾기 영상만 포함</label>
        </div></details>
      </fieldset>
      {error && <p className="text-danger" role="alert">{error}</p>}
      <div className="playlist-creator-actions"><button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? "저장 중…" : editing ? "변경 사항 저장" : "스마트 목록 저장"}</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>취소</button></div>
    </form>
  </section>;
}
