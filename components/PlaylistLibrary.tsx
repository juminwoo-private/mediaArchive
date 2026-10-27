"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import SmartPlaylists from "@/components/SmartPlaylists";
import { smartPlaylistConditions, smartPlaylistPlayQuery, type PlaylistSummary, type SmartPlaylistSummary } from "@/lib/playlist-display";
import { normalizeText } from "@/lib/media-filter";

export type { PlaylistSummary } from "@/lib/playlist-display";
type LibraryPlaylist = (PlaylistSummary & { kind: "manual" }) | (SmartPlaylistSummary & { kind: "smart" });

const NAME_MAX = 60;

/** 재생목록 모음 — 새로 만들기, 이름 바꾸기, 삭제 */
export default function PlaylistLibrary({ playlists, smartPlaylists }: { playlists: PlaylistSummary[]; smartPlaylists: SmartPlaylistSummary[] }) {
  const router = useRouter();
  const toast = useToast();
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [creator, setCreator] = useState<"smart" | null>(null);
  const [editingSmart, setEditingSmart] = useState<SmartPlaylistSummary | null>(null);
  const [kind, setKind] = useState<"all" | "manual" | "smart">("all");
  const [search, setSearch] = useState("");
  const [createdKey, setCreatedKey] = useState("");
  const newCard = useRef<HTMLAnchorElement>(null);
  const pendingFocus = useRef(false);
  const smartButton = useRef<HTMLButtonElement>(null);
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const smartEditButtons = useRef(new Map<string, HTMLButtonElement>());
  const all: LibraryPlaylist[] = [...playlists.map(p => ({ ...p, kind: "manual" as const })), ...smartPlaylists.map(p => ({ ...p, kind: "smart" as const }))];
  const filtered = all.filter(p => (kind === "all" || kind === p.kind) && normalizeText(p.name).includes(normalizeText(search.trim())));
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);
  useEffect(() => {
    if (!pendingFocus.current || !newCard.current) return;
    pendingFocus.current = false;
    newCard.current.focus();
    newCard.current.scrollIntoView({ block: "nearest" });
  }, [createdKey, playlists, smartPlaylists]);
  const created = (id: string, type: "manual" | "smart") => {
    setCreator(null); setEditingSmart(null); setSearch(""); setKind(type); setCreatedKey(`${type}:${id}`); pendingFocus.current = true;
  };
  const cancelCreate = () => {
    const id = editingSmart?.id;
    setCreator(null); setEditingSmart(null);
    requestAnimationFrame(() => (id ? smartEditButtons.current.get(id) : smartButton.current)?.focus());
  };
  const cancelDelete = () => {
    const key = deletingId;
    setDeletingId(null);
    if (key) requestAnimationFrame(() => deleteButtons.current.get(key)?.focus());
  };

  // 요청 → 실패 시 토스트, 성공 시 서버 데이터 새로고침
  const send = async (url: string, init: RequestInit, success: string, onError?: (message: string) => void) => {
    setBusy(true);
    const res = await fetch(url, init).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const message = data?.error ?? "요청을 처리하지 못했습니다.";
      toast(message, "error");
      onError?.(message);
      return false;
    }
    toast(success, "success");
    router.refresh();
    return data ?? {};
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || busy || creator !== null) return;
    setCreateError("");
    const ok = await send("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }, `"${name}" 재생목록을 만들었습니다. 영상은 나중에 담을 수 있습니다.`, setCreateError);
    if (ok) { setNewName(""); created(ok.playlist?.id ?? "", "manual"); }
  };

  const rename = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    const name = editName.trim();
    if (!name) return;
    const ok = await send(`/api/playlists/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }, "이름을 바꿨습니다.");
    if (ok) setEditingId(null);
  };

  const remove = async (playlist: LibraryPlaylist) => {
    const ok = await send(playlist.kind === "smart" ? "/api/library/views" : `/api/playlists/${playlist.id}`, playlist.kind === "smart"
      ? { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: playlist.name }) }
      : { method: "DELETE" }, `"${playlist.name}" 재생목록을 삭제했습니다.`);
    if (ok) setDeletingId(null);
  };

  return (
    <div className="playlist-library">
      <div className="page-header">
        <div>
          <h1 className="page-title">재생목록</h1>
          <p className="page-subtitle">직접 모은 목록과 조건에 따라 자동으로 채워지는 목록을 한곳에서 찾으세요.</p>
        </div>
        <div className="playlist-create-actions">
          <button type="button" className="btn btn-secondary" ref={smartButton} disabled={busy || creator !== null} aria-expanded={creator === "smart"} aria-controls={creator === "smart" ? "playlist-creator" : undefined} onClick={() => setCreator("smart")}><Icon name="slidersHorizontal" size={16} />스마트 목록 만들기</button>
        </div>
      </div>

      <div className="card playlist-quick-create">
        <form className="playlist-create" aria-label="새 재생목록 추가" aria-busy={busy} onSubmit={create}>
          <label className="field"><span className="field-label">새 재생목록 이름</span>
          <input
            className="input-field"
            placeholder="새 재생목록 이름"
            aria-label="새 재생목록 이름"
            value={newName}
            maxLength={NAME_MAX}
            aria-describedby={createError ? "playlist-create-hint playlist-create-error" : "playlist-create-hint"}
            aria-invalid={Boolean(createError)}
            required
            disabled={busy || creator !== null}
            onChange={e => { setNewName(e.target.value); setCreateError(""); }}
          />
          </label>
          <button type="submit" className="btn btn-primary" disabled={!newName.trim() || busy || creator !== null}>
            <Icon name="plus" size={16} strokeWidth={2.5} />
            {busy ? "처리 중…" : "재생목록 추가"}
          </button>
        </form>
        <p className="card-desc" id="playlist-create-hint">영상 선택 없이 빈 재생목록을 먼저 만들고, 원하는 영상을 나중에 담을 수 있습니다.</p>
        {createError && <p className="field-error" id="playlist-create-error" role="alert">{createError}</p>}
      </div>
      {creator === "smart" && <SmartPlaylists key={editingSmart?.id ?? "new"} editing={editingSmart} existingNames={smartPlaylists.map(p => p.name)} onCancel={cancelCreate} onCreated={id => { created(id, "smart"); toast(editingSmart ? "스마트 재생목록의 이름과 조건을 수정했습니다." : "스마트 재생목록을 저장했습니다. 조건에 맞는 영상이 자동으로 반영됩니다.", "success"); router.refresh(); }} />}

      <div className="playlist-toolbar">
        <div className="playlist-kind-filter" role="group" aria-label="재생목록 종류">
          {([['all', '전체', all.length], ['manual', '일반', playlists.length], ['smart', '스마트', smartPlaylists.length]] as const).map(([value, label, count]) => <button type="button" key={value} className={kind === value ? "is-active" : ""} aria-pressed={kind === value} onClick={() => setKind(value)}>{label} <span>{count}</span></button>)}
        </div>
        <label className="playlist-search"><span className="field-label">목록 찾기</span><input className="input-field" type="search" placeholder="재생목록 이름으로 검색" value={search} onChange={event => setSearch(event.target.value)} /></label>
      </div>
      <p className="playlist-results" role="status" aria-live="polite" aria-atomic="true">{filtered.length}개 재생목록{search.trim() && ` · “${search.trim()}” 검색 결과`}</p>

      {all.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="listVideo" size={28} /></div>
          <h2 className="empty-state-title">아직 재생목록이 없습니다</h2>
          <p className="empty-state-desc">
            위에서 이름을 입력해 첫 재생목록을 만들어 보세요. 영상은 나중에 담아도 됩니다.
          </p>
        </div>
      ) : filtered.length === 0 ? <div className="empty-state"><h2 className="empty-state-title">조건에 맞는 재생목록이 없습니다</h2><p className="empty-state-desc">검색어를 바꾸거나 전체 목록에서 찾아보세요.</p><button type="button" className="btn btn-secondary" onClick={() => { setKind("all"); setSearch(""); }}>전체 목록 보기</button></div> : (
        <ul className="playlist-grid" aria-label="저장한 재생목록">
          {filtered.map(p => {
            const smart = p.kind === "smart";
            const key = `${p.kind}:${p.id}`;
            const href = smart ? `/library${p.query}` : `/playlists/${p.id}`;
            return <li key={key} className={`playlist-card${smart ? " is-smart" : ""}${createdKey === key ? " is-created" : ""}`}>
              <Link href={href} className="playlist-cover" aria-label={`${p.name} ${smart ? "스마트" : "일반"} 재생목록 열기`}>
                {p.cover ? (
                  <Image src={p.cover} alt="" fill unoptimized />
                ) : (
                  <span className="thumb-placeholder"><Icon name={smart ? "slidersHorizontal" : "listVideo"} size={30} strokeWidth={1.5} /></span>
                )}
                <span className={`playlist-kind-badge${smart ? " is-smart" : ""}`}><Icon name={smart ? "slidersHorizontal" : "listVideo"} size={13} />{smart ? "스마트" : "일반"}</span>
                <span className="playlist-cover-count">
                  <Icon name="listVideo" size={14} />
                  {p.count}개
                </span>
              </Link>

              <div className="playlist-card-body">
                {!smart && editingId === p.id ? (
                  <form className="playlist-rename" onSubmit={e => rename(e, p.id)}>
                    <input
                      className="input-field"
                      aria-label="재생목록 이름"
                      value={editName}
                      maxLength={NAME_MAX}
                      onChange={e => setEditName(e.target.value)}
                      onKeyDown={e => { if (e.key === "Escape") setEditingId(null); }}
                      autoFocus
                    />
                    <button type="submit" className="icon-btn icon-btn-sm" aria-label="이름 저장" disabled={busy || !editName.trim()}>
                      <Icon name="check" size={16} />
                    </button>
                    <button type="button" className="icon-btn icon-btn-sm" aria-label="취소" onClick={() => setEditingId(null)}>
                      <Icon name="x" size={16} />
                    </button>
                  </form>
                ) : (
                  <Link href={href} className="playlist-card-title" ref={createdKey === key ? newCard : undefined} title={p.name} aria-label={`${p.name} ${smart ? "스마트" : "일반"} 재생목록 열기`}>{p.name}</Link>
                )}
                <p className="playlist-card-description">{smart ? "조건에 따라 자동 업데이트" : "직접 담은 영상 · 순서대로 재생"}</p>
                {smart && <ul className="playlist-conditions" aria-label={`${p.name} 저장 조건`}>{smartPlaylistConditions(p.query).map(condition => <li key={condition}>{condition}</li>)}</ul>}
                {p.count === 0 && <p className="playlist-card-empty">{smart ? "현재 조건에 맞는 영상이 없습니다. 조건에 맞는 영상이 생기면 여기에 표시됩니다." : "아직 담은 영상이 없습니다."}</p>}

                {deletingId === key ? (
                  <div className="inline-confirm" role="group" aria-label="재생목록 삭제 확인">
                    <span>{smart ? "저장한 조건을 삭제할까요? 영상은 유지됩니다." : "삭제할까요? 영상은 지워지지 않습니다."}</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={cancelDelete} disabled={busy}>취소</button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(p)} disabled={busy}>삭제</button>
                  </div>
                ) : (
                  <div className="playlist-card-actions">
                    {p.firstMediaId && (
                      <Link href={smart ? `/play/${p.firstMediaId}${smartPlaylistPlayQuery(p.query)}` : `/play/${p.firstMediaId}?list=${p.id}`} className="btn btn-primary btn-sm" aria-label={`${p.name} 모두 재생`}>
                        <Icon name="play" size={14} />
                        모두 재생
                      </Link>
                    )}
                    {smart && !p.firstMediaId && <Link href={href} className="btn btn-secondary btn-sm">목록 보기</Link>}
                    {!smart && p.count === 0 && <Link href="/library" className="btn btn-secondary btn-sm">보관함에서 영상 담기</Link>}
                    <span className="bulk-spacer" />
                    {smart && <button type="button" className="icon-btn icon-btn-sm" disabled={busy || creator !== null} aria-label={`${p.name} 스마트 목록 수정`} title="이름·조건 수정" ref={element => { if (element) smartEditButtons.current.set(p.id, element); else smartEditButtons.current.delete(p.id); }} onClick={() => { setEditingSmart(p); setCreator("smart"); setDeletingId(null); }}><Icon name="pencil" size={15} /></button>}
                    {!smart && <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${p.name} 이름 바꾸기`}
                      title="이름 바꾸기"
                      disabled={busy || creator !== null}
                      onClick={() => { setEditingId(p.id); setEditName(p.name); setDeletingId(null); }}
                    >
                      <Icon name="pencil" size={15} />
                    </button>}
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${p.name} ${smart ? "스마트" : "일반"} 목록 삭제`}
                      ref={element => { if (element) deleteButtons.current.set(key, element); else deleteButtons.current.delete(key); }}
                      title="삭제"
                      disabled={busy || creator !== null}
                      onClick={() => { setDeletingId(key); setEditingId(null); }}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                )}
              </div>
            </li>;
          })}
        </ul>
      )}
    </div>
  );
}
