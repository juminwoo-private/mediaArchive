"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useReturnFocus } from "@/lib/popup-focus";
import Icon from "@/components/Icon";
import { PlaylistCoverPhotos } from "@/components/PlaylistAlbumCover";
import { useSession } from "@/app/providers";
import { useToast, undoAction } from "@/components/Toast";

interface PlaylistOption {
  id: string;
  name: string;
  count: number;
  contains?: boolean;
  covers?: string[];
}

async function loadOptions(mediaId: string, signal?: AbortSignal): Promise<PlaylistOption[] | null> {
  const params = new URLSearchParams({ mediaId, covers: "1" });
  const res = await fetch(`/api/playlists?${params}`, { signal }).catch(() => null);
  return res?.ok ? (await res.json().catch(() => null))?.playlists ?? null : null;
}

/** 재생 화면의 "재생목록에 저장" — 체크로 넣고 빼기, 새 재생목록 만들기 */
export default function AddToPlaylist({ mediaId }: { mediaId: string }) {
  const session = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // 창을 닫으면 "재생목록에 저장" 버튼으로 키보드 포커스를 돌려준다
  useReturnFocus(open);
  const [playlists, setPlaylists] = useState<PlaylistOption[] | null>(null);
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controller = new AbortController();
    void loadOptions(mediaId, controller.signal).then(items => {
      if (!controller.signal.aborted) setPlaylists(items ?? []);
    });
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      controller.abort();
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, mediaId]);

  if (!session) return null;

  const toggle = async (playlist: PlaylistOption): Promise<boolean> => {
    setBusyId(playlist.id);
    const res = await fetch(
      playlist.contains
        ? `/api/playlists/${playlist.id}/items?mediaId=${encodeURIComponent(mediaId)}`
        : `/api/playlists/${playlist.id}/items`,
      playlist.contains
        ? { method: "DELETE" }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaId }) }
    ).catch(() => null);
    if (!res?.ok) {
      setBusyId(null);
      toast("재생목록을 변경하지 못했습니다.", "error");
      return false;
    }
    const items = await loadOptions(mediaId);
    setPlaylists(list => items ?? list?.map(p => p.id === playlist.id
      ? { ...p, contains: !p.contains, count: p.count + (p.contains ? -1 : 1), covers: p.count === 1 && p.contains ? [] : p.covers }
      : p) ?? null);
    setBusyId(null);
    if (playlist.contains) {
      const { undo } = await res.json();
      toast(`"${playlist.name}"에서 뺐습니다.`, "success", undoAction(toast, undo, () => {
        void loadOptions(mediaId).then(updated => { if (updated) setPlaylists(updated); });
      }));
    } else toast(`"${playlist.name}"에 저장했습니다.`, "success");
    return true;
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setBusyId("new");
    const res = await fetch("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => null);
    if (!res?.ok) {
      setBusyId(null);
      toast("재생목록을 만들지 못했습니다.", "error");
      return;
    }
    const { playlist } = await res.json();
    setNewName("");
    setBusyId(null);
    const added = await toggle({ ...playlist, contains: false });
    setPlaylists(list => list?.some(p => p.id === playlist.id) ? list : [
      { ...playlist, count: added ? 1 : 0, contains: added },
      ...(list ?? []),
    ]);
  };

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Icon name="listPlus" size={15} />
        재생목록에 저장
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal modal-sm" role="dialog" aria-modal="true" aria-labelledby="playlist-modal-title" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title" id="playlist-modal-title">재생목록에 저장</h2>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="닫기" title="닫기" autoFocus>
                <Icon name="x" size={18} />
              </button>
            </div>
            <div className="modal-body">
              {playlists === null ? (
                <div className="modal-status"><span className="spinner" />불러오는 중...</div>
              ) : playlists.length === 0 ? (
                <div className="modal-status">아직 재생목록이 없습니다. 아래에서 새로 만들어 보세요.</div>
              ) : (
                <ul className="file-list">
                  {playlists.map(p => (
                    <li key={p.id}>
                      <button type="button" className="file-item" onClick={() => toggle(p)} disabled={busyId !== null} aria-pressed={Boolean(p.contains)}>
                        <Icon name={p.contains ? "checkSquare" : "square"} size={18} className={p.contains ? "text-primary" : undefined} />
                        <PlaylistCoverPhotos covers={p.covers ?? []} compact />
                        <span className="file-item-name">{p.name}</span>
                        <span className="count-pill">{p.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <form className="modal-toolbar modal-footer-form" onSubmit={create}>
              <input
                className="input-field"
                placeholder="새 재생목록 이름"
                aria-label="새 재생목록 이름"
                value={newName}
                maxLength={60}
                onChange={e => setNewName(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={!newName.trim() || busyId !== null}>
                <Icon name="plus" size={16} />
                만들기
              </button>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
