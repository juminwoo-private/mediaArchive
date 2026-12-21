"use client";
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { formatFileSize } from "@/lib/format-file-size";
import { useSharedStorage } from "@/lib/use-shared-storage";
import ItemThumbnail from "@/components/ItemThumbnail";
import styles from "./RecoveryTools.module.css";

type TrashItem = { id: string; title: string; deletedAt: string; personName: string | null; thumbnail: string | null; fileSize: number | null };
type Restore = { id: string; counts: Record<string, number>; bytes: number };
type Preview = { token: string; count: number; bytes: number; reclaimableBytes: number; missingPath: string | null; legacy: boolean;
  paths: { path: string; bytes: number; backedUp: boolean }[] };
type Listing = { items: TrashItem[]; more: boolean; pending: { id: string; committed: boolean }[] };

export default function RecoveryTools() {
  const session = useSession(); const toast = useToast();
  const keepFiles = useSharedStorage();
  const [items, setItems] = useState<{ owner: typeof session; query: string; rows: TrashItem[]; more: boolean; pending: Listing["pending"] } | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ item: TrashItem; info: Preview; owner: typeof session } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const bulkDialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [restore, setRestore] = useState<Restore | null>(null); const [notice, setNotice] = useState("");
  const query = new URLSearchParams({ q: search.trim(), sort }).toString();
  const listUrl = "/api/library/trash?" + query;
  const refresh = async (offset = 0) => {
    const res = await fetch(listUrl + "&offset=" + offset, { cache: "no-store" });
    if (!res.ok) throw new Error("휴지통 목록을 불러오지 못했습니다.");
    const data: Listing = await res.json();
    setLoadError(false);
    setItems(previous => {
      const existing = offset && previous && previous.owner === session && previous.query === query ? previous.rows : [];
      const rows = [...new Map([...existing, ...data.items].map(row => [row.id, row])).values()];
      return { owner: session, query, rows, more: data.more, pending: data.pending };
    });
  };
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    void fetch(listUrl, { signal: controller.signal, cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw Error();
        const data: Listing = await res.json();
        if (!controller.signal.aborted) {
          setLoadError(false);
          setItems({ owner: session, query, rows: data.items, more: data.more, pending: data.pending });
        }
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [session, query, listUrl]);
  const currentPreview = preview?.owner === session ? preview : null;
  useEffect(() => {
    if (currentPreview && !dialog.current?.open) dialog.current?.showModal();
  }, [currentPreview]);
  if (!session) return null;
  const listing = items?.owner === session && items.query === query ? items : null;
  const rows = listing?.rows ?? [];
  const pending = new Set(listing?.pending.map(job => job.id));
  const selectable = rows.filter(item => !pending.has(item.id));
  const selection = selectable.filter(item => selected.has(item.id));
  const selectAll = selection.length === Math.min(selectable.length, 50);
  const selectedBytes = selection.reduce((sum, item) => sum + (item.fileSize ?? 0), 0);
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); } catch (error) { toast(error instanceof Error ? error.message : "작업 실패", "error"); } finally { setBusy(false); } };
  const request = async (url: string, init: RequestInit) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new Error(data?.error || "서버 응답을 확인하지 못했습니다. 휴지통을 새로고침하세요.");
    return data;
  };
  const act = (item: TrashItem, token?: string) => void run(async () => {
    const permanent = token !== undefined;
    try {
      const result = await request("/api/library/trash", { method: permanent ? "DELETE" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, deletedAt: item.deletedAt, token, confirm: permanent ? "PERMANENT_DELETE" : undefined }) });
      if (result.pending) toast("보관함에서 삭제했지만 임시 파일 정리가 남았습니다.", "error");
      else toast(permanent ? (result.keptFiles ? "목록에서 영구 삭제했습니다. NAS 파일은 남겼습니다." : "영구 삭제했습니다") : "영상과 관련 정보를 복원했습니다", "success");
      setSelected(previous => new Set([...previous].filter(id => id !== item.id)));
    } finally { await refresh(); }
  });
  return <section id="trash" className="card"><div className="card-header"><div><h2 className="card-title">백업·복원·휴지통</h2><p className="card-desc">일반 삭제는 파일을 보존합니다. 영구 삭제하기 전까지 복원할 수 있습니다.{keepFiles && " 다른 PC의 서버와 저장 폴더를 같이 쓰는 중이라 영구 삭제해도 NAS 파일은 남습니다."}</p></div></div>
    <div className="card-body stack">
      {listing?.pending.map(job => <div className="alert alert-warning" key={job.id}>
        <span>{job.committed ? "임시 파일 삭제가 남아 있습니다." : "중단된 삭제 작업의 원본 복구가 필요합니다."}</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(async () => {
          await request("/api/library/trash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job.id, retry: true }) });
          await refresh();
          toast("파일 정리를 완료했습니다.", "success");
        })}>{job.committed ? "정리 재시도" : "원본 복구"}</button>
      </div>)}
      <div className={styles.controls}>
        <label className="field"><span className="field-label">휴지통 검색</span>
          <input type="search" value={search} maxLength={150} placeholder="제목 또는 인물" disabled={busy} onChange={event => {
            setSearch(event.target.value); setSelected(new Set()); setLoadError(false);
          }} />
        </label>
        <label className="field"><span className="field-label">정렬</span>
          <select value={sort} disabled={busy} onChange={event => { setSort(event.target.value); setSelected(new Set()); setLoadError(false); }}>
            <option value="recent">최근 삭제순</option>
            <option value="size">용량 큰 순</option>
          </select>
        </label>
      </div>
      {!!selectable.length && <div className="btn-group">
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() =>
          setSelected(selectAll ? new Set() : new Set(selectable.slice(0, 50).map(item => item.id)))
        }>{selectAll ? "선택 해제" : "목록 선택 (최대 50개)"}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !selection.length} onClick={() => void run(async () => {
          try {
            const result = await request("/api/library/trash", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ items: selection.map(({ id, deletedAt }) => ({ id, deletedAt })) }) });
            setSelected(new Set());
            toast(`영상 ${result.restored}개를 복원했습니다.`, "success");
          } finally { await refresh(); }
        })}>선택 복원 ({selection.length})</button>
        <button type="button" className="btn btn-danger-ghost btn-sm" disabled={busy || !selection.length}
          onClick={() => bulkDialog.current?.showModal()}>선택 영구 삭제 ({selection.length})</button>
      </div>}
      <dialog ref={bulkDialog} className={styles.preview} aria-labelledby="trash-bulk-title">
        <h3 id="trash-bulk-title">{keepFiles ? "선택한 영상 목록에서 영구 삭제" : "선택한 영상 영구 삭제"}</h3>
        {/* 크기를 모르는 영상(링크로 받은 것 등)만 고르면 0 B로 보이지 않게 합계를 뺀다 */}
        <p>영상 {selection.length}개{selectedBytes > 0 && ` · 원본 합계 ${formatFileSize(selectedBytes)}`}</p>
        {keepFiles ? <>
          <p className={styles.keep}>NAS를 다른 PC의 서버와 같이 쓰는 중이라 <strong>파일은 지우지 않고 남깁니다.</strong> 다른 서버에서는 계속 볼 수 있습니다.</p>
          <p>이 서버의 재생목록·이어보기·인물·태그 기록이 삭제되며 되돌릴 수 없습니다.</p>
        </> : <p>영상 파일과 관련 기록이 모두 삭제되며 되돌릴 수 없습니다. 삭제 당시 파일 정보가 없는 예전 항목은 건너뛰니, 남으면 하나씩 영구 삭제로 파일을 확인해 주세요.</p>}
        <div className="btn-group">
          <button type="button" className="btn btn-secondary" autoFocus onClick={() => bulkDialog.current?.close()}>취소</button>
          <button type="button" className="btn btn-danger-ghost" onClick={() => {
            bulkDialog.current?.close();
            void run(async () => {
              try {
                const result = await request("/api/library/trash", { method: "DELETE", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ items: selection.map(({ id, deletedAt }) => ({ id, deletedAt })), confirm: "PERMANENT_DELETE" }) });
                setSelected(new Set());
                const notes = [result.pending && `임시 파일 정리 남음 ${result.pending}개`, result.skipped && `건너뜀 ${result.skipped}개`].filter(Boolean).join(" · ");
                toast(`영상 ${result.deleted}개를 ${keepFiles ? "목록에서 " : ""}영구 삭제했습니다.${keepFiles ? " NAS 파일은 남겼습니다." : ""}${notes ? ` (${notes})` : ""}`, result.skipped || result.pending ? "error" : "success");
              } finally { await refresh(); }
            });
          }}>{selection.length}개 {keepFiles ? "목록에서 삭제" : "영구 삭제"}</button>
        </div>
      </dialog>
      {loadError ? <button className="btn btn-secondary" disabled={busy} onClick={() => void run(() => refresh())}>휴지통 다시 불러오기</button>
        : !listing ? <p role="status">휴지통 확인 중…</p> : rows.length ? <ul className="trash-list">{rows.map(item => (
        <li key={item.id} className="trash-item">
          <ItemThumbnail className="trash-thumb" src={item.thumbnail} />
          <div className="trash-item-details">
            <strong>{item.title}</strong>
            <small>{[item.personName, new Date(item.deletedAt).toLocaleDateString("ko-KR"), item.fileSize !== null && formatFileSize(item.fileSize)].filter(Boolean).join(" · ")}</small>
          </div>
          <div className="btn-group">
            <input type="checkbox" aria-label={item.title + " 선택"} checked={selected.has(item.id)}
              disabled={busy || pending.has(item.id) || (!selected.has(item.id) && selection.length >= 50)} onChange={event => {
                const checked = event.target.checked;
                setSelected(previous => {
                  const next = new Set(previous);
                  if (checked) next.add(item.id);
                  else next.delete(item.id);
                  return next;
                });
              }} />
            <button className="btn btn-secondary btn-sm" disabled={busy || pending.has(item.id)} onClick={() => act(item)}>복원</button>
            <button className="btn btn-danger-ghost btn-sm" disabled={busy || pending.has(item.id)} onClick={() => void run(async () => {
              const info: Preview = await request("/api/library/trash?preview=" + encodeURIComponent(item.id), { cache: "no-store" });
              setPreview({ item, info, owner: session });
            })}>영구 삭제</button>
          </div>
        </li>
      ))}</ul> : <p>{search.trim() ? "검색 결과가 없습니다." : "휴지통이 비어 있습니다. 숨긴 영상은 시크릿 모드에서만 표시됩니다."}</p>}
      {listing?.more && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => refresh(rows.length))}>휴지통 더 보기</button>}
      {currentPreview && <dialog ref={dialog} className={styles.preview} aria-labelledby="trash-preview-title" onClose={() => setPreview(null)}>
        <h3 id="trash-preview-title">{keepFiles ? "목록에서 영구 삭제" : "영구 삭제 확인"}</h3>
        <p>{currentPreview.item.title}</p>
        {keepFiles ? <>
          <p className={styles.keep}>NAS를 다른 PC의 서버와 같이 쓰는 중이라 <strong>{currentPreview.info.count ? `파일 ${currentPreview.info.count}개는 ` : "파일은 "}지우지 않고 남깁니다.</strong> 다른 서버에서는 계속 볼 수 있습니다.</p>
          <p>이 서버의 재생목록·이어보기·인물·태그 기록이 삭제되며 되돌릴 수 없습니다.</p>
        </> : <>
          <p>삭제 파일 {currentPreview.info.count}개 · 확보 예상 용량 {formatFileSize(currentPreview.info.reclaimableBytes)}</p>
          {!!currentPreview.info.paths.length && <ul className={styles.paths}>{currentPreview.info.paths.map(file =>
            <li key={file.path}><span>{file.path}</span><small>{formatFileSize(file.bytes)} · {file.backedUp ? "백업 사본 확인됨" : "백업 사본 확인 안 됨"}</small></li>
          )}</ul>}
          {currentPreview.info.missingPath && <p className={styles.path}>원본이 없는 경로 {currentPreview.info.missingPath}</p>}
          {currentPreview.info.legacy && <p>삭제 당시의 파일 정보를 확인할 수 없습니다. 이 경로에 다른 파일을 저장했다면 취소하세요.</p>}
          <p>관련 기록도 삭제되며 되돌릴 수 없습니다.</p>
        </>}
        <div className="btn-group">
          <button type="button" className="btn btn-secondary" autoFocus onClick={() => dialog.current?.close()}>취소</button>
          <button type="button" className="btn btn-danger-ghost" onClick={() => {
            dialog.current?.close();
            act(currentPreview.item, currentPreview.info.token);
          }}>{keepFiles ? "목록에서 삭제" : "영구 삭제"}</button>
        </div>
      </dialog>}
      {session.role === "ADMIN" && <>
        <p>계정·목록·착장 사진이 들어 있는 DB는 하루 간격으로 자동 백업하고 무결성을 검사합니다. 최근 14개를 보관합니다. 원본 파일은 아래 <a href="#media-file-backup">영상·사진·자막 백업</a>에서 설정할 수 있습니다.</p>
        <button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { const data = await request("/api/library/backup", { method: "POST" }); setNotice(`백업 완료: ${data.backup.name}`); })}>지금 DB 백업</button>
        <label className="field"><span className="field-label">DB 백업 검사 후 복원 예약</span><input type="file" accept=".db,.sqlite,.sqlite3" disabled={busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          setRestore(null);
          if (file) void run(async () => {
            setNotice("백업 파일을 전송하고 검사하는 중…");
            try {
              const data: Restore = await request("/api/library/restore", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
              setRestore(data);
              setNotice("백업 파일 무결성 검사를 통과했습니다.");
            } catch (error) {
              setNotice("");
              throw error;
            }
          });
        }} /></label>
        {restore && <div className="alert alert-warning"><div className="alert-body"><p>복원할 계정 {restore.counts.User}개 · 영상 {restore.counts.Media}개 · 이어보기 {restore.counts.WatchProgress}개</p><p>예약 후 서버를 완전히 종료하고 다시 실행하면 복원합니다. 현재 DB는 교체 전에 다시 백업합니다. 영상 원본은 덮어쓰지 않습니다.</p><button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { if (!window.confirm("이 백업으로 다음 서버 시작 때 DB를 복원할까요? 현재 DB는 먼저 백업됩니다.")) return; await request("/api/library/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: restore.id, confirm: "RESTORE_ON_RESTART" }) }); setNotice("복원을 예약했습니다. 서버를 완전히 종료한 뒤 다시 실행하세요."); setRestore(null); })}>다음 시작 시 복원 예약</button></div></div>}
      </>}
      {notice && <p role="status">{notice}</p>}
    </div>
  </section>;
}
