"use client";

import { useRef, useState, type FormEvent, type PointerEvent } from "react";
import Link from "next/link";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { addInstantQueueItem, INSTANT_QUEUE_LIMIT } from "@/lib/instant-queue";
import { changeInstantQueue, instantQueueOwner, useInstantQueue } from "@/lib/use-instant-queue";

export function AddToInstantQueue({ id }: { id: string }) {
  const owner = instantQueueOwner(useSession());
  const toast = useToast();
  if (!owner) return null;
  const add = (position: "next" | "end") => {
    let full = false;
    const saved = changeInstantQueue(owner, ids => {
      if (ids.length >= INSTANT_QUEUE_LIMIT && !ids.includes(id)) { full = true; return ids; }
      return addInstantQueueItem(ids, id, position);
    });
    if (!saved || full) toast(full ? "대기열이 가득 찼습니다" : "대기열을 저장하지 못했습니다", "error");
    else toast(position === "next" ? "다음 재생으로 지정했습니다" : "대기열에 추가했습니다", "success");
  };
  return <>
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => add("next")}>다음 재생</button>
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => add("end")}>대기열 추가</button>
  </>;
}

function InstantQueueContents({ owner }: { owner: string }) {
  const { ids, items, ready, error, retry } = useInstantQueue(owner);
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [playlist, setPlaylist] = useState<{ id: string; name: string }>();
  const drag = useRef<{ id: string; pointer: number; y: number } | null>(null);
  const targetRow = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const move = (id: string, target: string) => {
    if (id === target) return;
    changeInstantQueue(owner, list => {
      const from = list.indexOf(id);
      const to = list.indexOf(target);
      if (from < 0 || to < 0) return list;
      list.splice(from, 1);
      list.splice(to, 0, id);
      return list;
    });
  };
  const finishDrag = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const source = drag.current;
    if (!source || source.pointer !== event.pointerId) return;
    if (commit && targetRow.current) move(source.id, targetRow.current);
    drag.current = null;
    targetRow.current = null;
    setDropTarget(null);
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !items.length) return;
    const name = new FormData(event.currentTarget).get("name");
    setSaving(true);
    try {
      const result = await fetch("/api/instant-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: items.map(item => item.id), name }),
      });
      if (!result.ok) throw new Error();
      setPlaylist((await result.json()).playlist);
      toast("재생목록을 만들었습니다", "success");
    } catch {
      toast("재생목록을 저장하지 못했습니다", "error");
    } finally {
      setSaving(false);
    }
  };
  return <div className="instant-queue-contents">
    {!ready && !error && <p role="status">대기열 확인 중</p>}
    {error && <p role="status">대기열을 불러오지 못했습니다. <button type="button" className="btn btn-ghost btn-sm" onClick={retry}>다시 시도</button></p>}
    {ready && !items.length && <p>대기열이 비어 있습니다.</p>}
    {!!items.length && <ol className="instant-queue-items">
      {items.map(({ id, title }, index) => <li key={id} data-queue-row={id} data-drop-target={dropTarget === id || undefined}>
        <button type="button" className="btn btn-ghost btn-sm instant-queue-grip" tabIndex={-1} aria-label={`${title} 끌어서 이동`} title="끌어서 순서 바꾸기"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            drag.current = { id, pointer: event.pointerId, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const source = drag.current;
            if (!source || source.pointer !== event.pointerId || Math.abs(event.clientY - source.y) < 5) return;
            const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-queue-row]");
            targetRow.current = row?.parentElement === event.currentTarget.closest("ol") ? row?.dataset.queueRow ?? null : null;
            setDropTarget(targetRow.current);
          }}
          onPointerUp={event => finishDrag(event, true)} onPointerCancel={event => finishDrag(event, false)}>⠿</button>
        <Link href={`/play/${encodeURIComponent(id)}?autoplay=1`} onClick={() => changeInstantQueue(owner, list => list.filter(item => item !== id))}>{title}</Link>
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`${title} 위로 이동`} title="위로" disabled={index === 0} onClick={() => move(id, items[index - 1].id)}>↑</button>
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`${title} 아래로 이동`} title="아래로" disabled={index === items.length - 1} onClick={() => move(id, items[index + 1].id)}>↓</button>
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`${title} 제거`} onClick={() => changeInstantQueue(owner, list => list.filter(item => item !== id))}>제거</button>
      </li>)}
    </ol>}
    {ready && ids.length > items.length && <button type="button" className="btn btn-ghost btn-sm"
      onClick={() => changeInstantQueue(owner, list => list.filter(id => items.some(item => item.id === id)))}>이용할 수 없는 항목 정리</button>}
    {!!items.length && <form onSubmit={save} className="instant-queue-save">
      <label>재생목록 이름 <input className="input-field" name="name" required maxLength={60} /></label>
      <button type="submit" className="btn btn-secondary btn-sm" disabled={saving}>재생목록으로 저장</button>
    </form>}
    {playlist && <Link href={`/playlists/${playlist.id}`}>{playlist.name} 열기</Link>}
  </div>;
}

export default function InstantQueuePanel() {
  const owner = instantQueueOwner(useSession());
  const [open, setOpen] = useState(false);
  if (!owner) return null;
  return <details className="card instant-queue" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>재생 대기열</summary>
    {open && <InstantQueueContents key={owner} owner={owner} />}
  </details>;
}
