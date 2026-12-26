"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast, undoAction } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import PlaylistAddMedia from "@/components/PlaylistAddMedia";
import { useCurrentPlayback } from "@/components/PersistentPlayer";

export interface PlaylistEntry {
  id: string;
  title: string;
  thumb: string | null;
  durationSec: number | null;
  personName: string | null;
  audioOnly?: boolean;
}

interface PlaylistEditorProps {
  playlist: { id: string; name: string };
  initialItems: PlaylistEntry[];
}

/** 재생목록 상세 — 모두 재생, 순서 바꾸기, 빼기, 이름 바꾸기, 삭제 */
export default function PlaylistEditor({ playlist, initialItems }: PlaylistEditorProps) {
  const router = useRouter();
  const toast = useToast();
  const playback = useCurrentPlayback();
  const [items, setItems] = useState(initialItems);
  const [syncedInitialItems, setSyncedInitialItems] = useState(initialItems);
  const [name, setName] = useState(playlist.name);
  const [syncedPlaylistName, setSyncedPlaylistName] = useState(playlist.name);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(playlist.name);
  if (initialItems !== syncedInitialItems) {
    setSyncedInitialItems(initialItems);
    setItems(initialItems);
  }
  if (playlist.name !== syncedPlaylistName) {
    setSyncedPlaylistName(playlist.name);
    setName(playlist.name);
    if (!editing) setEditName(playlist.name);
  }
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [failedArt, setFailedArt] = useState<string[]>([]);
  const addButton = useRef<HTMLButtonElement>(null);

  const itemsUrl = `/api/playlists/${playlist.id}/items`;
  const totalSec = items.reduce((sum, i) => sum + (i.durationSec ?? 0), 0);
  const listQuery = `?list=${playlist.id}`;
  const playHref = (mediaId: string) => `/play/${mediaId}${listQuery}`;
  const artworkCounts = new Map<string, number>();
  const artworkKey = (thumb: string) => {
    if (!thumb.startsWith("/api/stream?")) return thumb;
    const version = new URLSearchParams(thumb.split("?")[1]).get("v");
    return version ? `local:${version}` : thumb;
  };
  const artwork = items.flatMap(item => item.thumb && !failedArt.includes(item.thumb)
    ? [{ thumb: item.thumb, key: artworkKey(item.thumb), audioOnly: item.audioOnly }]
    : []);
  for (const { key } of artwork) {
    artworkCounts.set(key, (artworkCounts.get(key) ?? 0) + 1);
  }
  const albumCover = artwork.find(item => (artworkCounts.get(item.key) ?? 0) > 1)?.thumb
    ?? artwork.find(item => item.audioOnly)?.thumb;
  const cover = albumCover ?? artwork[0]?.thumb;

  const request = async (url: string, init: RequestInit) => {
    setBusy(true);
    const res = await fetch(url, init).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      toast(data?.error ?? "요청을 처리하지 못했습니다.", "error");
    }
    return res?.ok ? res : null;
  };

  // 화면을 먼저 바꾸고, 저장에 실패하면 되돌린다
  const move = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const previous = items;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
    const ok = await request(itemsUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaIds: next.map(i => i.id) }),
    });
    if (!ok) {
      setItems(previous);
      return;
    }
    router.refresh();
  };

  const removeItem = async (item: PlaylistEntry) => {
    const ok = await request(`${itemsUrl}?mediaId=${encodeURIComponent(item.id)}`, { method: "DELETE" });
    if (!ok) return;
    setItems(list => list.filter(i => i.id !== item.id));
    const payload = await ok.json().catch(() => null);
    const undo = payload?.undo;
    const index = items.findIndex(i => i.id === item.id);
    toast("재생목록에서 뺐습니다.", "success", undoAction(toast, undo, () => {
      setItems(list => {
        if (list.some(entry => entry.id === item.id)) return list;
        const after = items.slice(index + 1).find(entry => list.some(i => i.id === entry.id));
        const at = after ? list.findIndex(i => i.id === after.id) : Math.min(index, list.length);
        return [...list.slice(0, at), item, ...list.slice(at)];
      });
      router.refresh();
    }));
    router.refresh();
  };

  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = editName.trim();
    if (!value) return;
    const ok = await request(`/api/playlists/${playlist.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: value }),
    });
    if (!ok) return;
    setName(value);
    setEditing(false);
    toast("이름을 바꿨습니다.", "success");
    router.refresh();
  };

  const removePlaylist = async () => {
    const ok = await request(`/api/playlists/${playlist.id}`, { method: "DELETE" });
    if (!ok) return;
    toast(`"${name}" 재생목록을 삭제했습니다.`, "success");
    router.push("/playlists");
    router.refresh();
  };

  return (
    <div className="page-narrow playlist-detail">
      <Link href="/playlists" className="back-link">
        <Icon name="arrowLeft" size={17} />
        재생목록
      </Link>

      <div className="page-header playlist-header">
        <div>
          {editing ? (
            <form className="playlist-rename" onSubmit={rename}>
              <input
                className="input-field"
                aria-label="재생목록 이름"
                value={editName}
                maxLength={60}
                onChange={e => setEditName(e.target.value)}
                onKeyDown={e => { if (e.key === "Escape") setEditing(false); }}
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !editName.trim()}>저장</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>취소</button>
            </form>
          ) : (
            <h1 className="page-title">{name}</h1>
          )}
          <p className="page-subtitle">
            영상 {items.length}개{totalSec > 0 ? ` · 총 ${formatDuration(totalSec)}` : ""}
          </p>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn btn-secondary" ref={addButton} disabled={busy} aria-expanded={adding} aria-controls={adding ? "playlist-add-media" : undefined} onClick={() => setAdding(prev => !prev)}>
            <Icon name="listPlus" size={16} />곡·영상 추가
          </button>
          {items.length > 0 && (
            <Link href={playHref(items[0].id)} className="btn btn-primary">
              <Icon name="play" size={16} />
              모두 재생
            </Link>
          )}
          {!editing && (
            <button
              type="button"
              className="icon-btn"
              aria-label="이름 바꾸기"
              title="이름 바꾸기"
              disabled={busy}
              onClick={() => { setEditName(name); setEditing(true); }}
            >
              <Icon name="pencil" size={17} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="재생목록 삭제"
            title="재생목록 삭제"
            disabled={busy}
            onClick={() => setConfirmingDelete(true)}
          >
            <Icon name="trash" size={17} />
          </button>
        </div>
      </div>

      {confirmingDelete && (
        <div className="alert alert-warning inline-confirm" role="group" aria-label="재생목록 삭제 확인">
          <Icon name="alertTriangle" size={18} />
          <span className="alert-body">이 재생목록을 삭제할까요? 담긴 영상은 라이브러리에 그대로 남습니다.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmingDelete(false)} disabled={busy}>취소</button>
          <button type="button" className="btn btn-danger btn-sm" onClick={removePlaylist} disabled={busy}>삭제</button>
        </div>
      )}

      {adding && <PlaylistAddMedia playlistId={playlist.id} items={items} busy={busy} setBusy={setBusy} onClose={() => { setAdding(false); requestAnimationFrame(() => addButton.current?.focus()); }} onAdded={added => {
        setItems(previous => {
          const existing = new Set(previous.map(item => item.id));
          return [...previous, ...added.filter(item => !existing.has(item.id))];
        });
        router.refresh();
      }} />}

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="listVideo" size={28} /></div>
          <h2 className="empty-state-title">담긴 영상이 없습니다</h2>
          <p className="empty-state-desc">위의 &quot;곡·영상 추가&quot; 버튼으로 보관함에서 원하는 항목을 담아 보세요.</p>
        </div>
      ) : (
        <div className="playlist-jacket">
          <div className="playlist-jacket-art" aria-hidden="true">
            <div className="playlist-jacket-photo" data-album={Boolean(albumCover) || undefined}>
              {cover ? (
                <Image src={cover} alt="" fill unoptimized sizes="(max-width: 640px) 70vw, 320px"
                  onError={() => setFailedArt(current => [...current, cover])} />
              ) : <Icon name="listVideo" size={46} strokeWidth={1.35} />}
            </div>
          </div>
          <ol className="playlist-items" aria-label="재생 순서">
            {items.map((item, index) => {
              const duration = formatDuration(item.durationSec);
              const current = playback?.id === item.id && playback.listQuery === listQuery;
              const thumb = item.thumb;
              const showThumb = thumb && !item.audioOnly && artworkCounts.get(artworkKey(thumb)) === 1 && !failedArt.includes(thumb);
              return (
                <li key={item.id} className={`playlist-item${current ? " is-current" : ""}`}>
                  <Link href={playHref(item.id)} className="playlist-item-link" aria-current={current ? "true" : undefined}>
                    <span className="playlist-item-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    {showThumb && <span className="playlist-item-thumb">
                      <Image src={thumb} alt="" fill unoptimized sizes="96px"
                        onError={() => setFailedArt(current => [...current, thumb])} />
                    </span>}
                    <span className="playlist-item-text">
                      <span className="playlist-item-title" title={item.title}>{item.title}</span>
                      {(item.personName || current) && <span className="playlist-item-meta">
                        {[item.personName, current && (playback.playing ? "재생 중" : "현재 곡")].filter(Boolean).join(" · ")}
                      </span>}
                    </span>
                    {duration && <span className="playlist-item-duration">{duration}</span>}
                  </Link>
                  <div className="playlist-item-actions">
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => move(index, -1)}
                      disabled={busy || index === 0}
                      aria-label={`${item.title} 위로 올리기`}
                      title="위로"
                    >
                      <Icon name="arrowUp" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => move(index, 1)}
                      disabled={busy || index === items.length - 1}
                      aria-label={`${item.title} 아래로 내리기`}
                      title="아래로"
                    >
                      <Icon name="arrowDown" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => removeItem(item)}
                      disabled={busy}
                      aria-label={`${item.title} 재생목록에서 빼기`}
                      title="재생목록에서 빼기"
                    >
                      <Icon name="x" size={15} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
