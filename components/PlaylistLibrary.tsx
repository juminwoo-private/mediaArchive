"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";

export interface PlaylistSummary {
  id: string;
  name: string;
  count: number;
  cover: string | null;
  firstMediaId: string | null;
}

const NAME_MAX = 60;

/** 재생목록 모음 — 새로 만들기, 이름 바꾸기, 삭제 */
export default function PlaylistLibrary({ playlists }: { playlists: PlaylistSummary[] }) {
  const router = useRouter();
  const toast = useToast();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // 요청 → 실패 시 토스트, 성공 시 서버 데이터 새로고침
  const send = async (url: string, init: RequestInit, success: string) => {
    setBusy(true);
    const res = await fetch(url, init).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      toast(data?.error ?? "요청을 처리하지 못했습니다.", "error");
      return false;
    }
    toast(success, "success");
    router.refresh();
    return true;
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const ok = await send("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }, `"${name}" 재생목록을 만들었습니다.`);
    if (ok) setNewName("");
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

  const remove = async (playlist: PlaylistSummary) => {
    const ok = await send(`/api/playlists/${playlist.id}`, { method: "DELETE" }, `"${playlist.name}" 재생목록을 삭제했습니다.`);
    if (ok) setDeletingId(null);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">재생목록</h1>
          <p className="page-subtitle">영상을 원하는 순서로 모아 이어서 볼 수 있습니다.</p>
        </div>
        <form className="playlist-create" onSubmit={create}>
          <input
            className="input-field"
            placeholder="새 재생목록 이름"
            aria-label="새 재생목록 이름"
            value={newName}
            maxLength={NAME_MAX}
            onChange={e => setNewName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!newName.trim() || busy}>
            <Icon name="plus" size={16} strokeWidth={2.5} />
            만들기
          </button>
        </form>
      </div>

      {playlists.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="listVideo" size={28} /></div>
          <h2 className="empty-state-title">아직 재생목록이 없습니다</h2>
          <p className="empty-state-desc">
            위에서 새로 만들거나, 재생 화면의 &quot;재생목록에 저장&quot; 버튼으로 영상을 담아 보세요.
          </p>
        </div>
      ) : (
        <ul className="playlist-grid">
          {playlists.map(p => (
            <li key={p.id} className="playlist-card">
              <Link href={`/playlists/${p.id}`} className="playlist-cover" aria-label={`${p.name} 열기`}>
                {p.cover ? (
                  <Image src={p.cover} alt="" fill unoptimized />
                ) : (
                  <span className="thumb-placeholder"><Icon name="listVideo" size={30} strokeWidth={1.5} /></span>
                )}
                <span className="playlist-cover-count">
                  <Icon name="listVideo" size={14} />
                  {p.count}개
                </span>
              </Link>

              <div className="playlist-card-body">
                {editingId === p.id ? (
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
                  <Link href={`/playlists/${p.id}`} className="playlist-card-title" title={p.name}>{p.name}</Link>
                )}

                {deletingId === p.id ? (
                  <div className="inline-confirm" role="group" aria-label="재생목록 삭제 확인">
                    <span>삭제할까요? 영상은 지워지지 않습니다.</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeletingId(null)} disabled={busy}>취소</button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(p)} disabled={busy}>삭제</button>
                  </div>
                ) : (
                  <div className="playlist-card-actions">
                    {p.firstMediaId && (
                      <Link href={`/play/${p.firstMediaId}?list=${p.id}`} className="btn btn-primary btn-sm">
                        <Icon name="play" size={14} />
                        모두 재생
                      </Link>
                    )}
                    <span className="bulk-spacer" />
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${p.name} 이름 바꾸기`}
                      title="이름 바꾸기"
                      onClick={() => { setEditingId(p.id); setEditName(p.name); setDeletingId(null); }}
                    >
                      <Icon name="pencil" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${p.name} 삭제`}
                      title="삭제"
                      onClick={() => { setDeletingId(p.id); setEditingId(null); }}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
