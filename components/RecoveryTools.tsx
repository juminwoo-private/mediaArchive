"use client";
import { useEffect, useState } from "react";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import ItemThumbnail from "@/components/ItemThumbnail";

type TrashItem = { id: string; title: string; deletedAt: string; personName: string | null; thumbnail: string | null };
type Restore = { id: string; counts: Record<string, number>; bytes: number };
export default function RecoveryTools() {
  const session = useSession(); const toast = useToast();
  const [items, setItems] = useState<{ owner: typeof session; rows: TrashItem[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<Restore | null>(null); const [notice, setNotice] = useState("");
  const refresh = async () => {
    const res = await fetch("/api/library/trash", { cache: "no-store" });
    if (res.ok) setItems({ owner: session, rows: (await res.json()).items });
  };
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    void fetch("/api/library/trash", { signal: controller.signal, cache: "no-store" })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted && data) setItems({ owner: session, rows: data.items }); })
      .catch(() => {});
    return () => controller.abort();
  }, [session]);
  if (!session) return null;
  const rows = items?.owner === session ? items.rows : [];
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); } catch (error) { toast(error instanceof Error ? error.message : "작업 실패", "error"); } finally { setBusy(false); } };
  const request = async (url: string, init: RequestInit) => { const res = await fetch(url, init); const data = await res.json(); if (!res.ok) throw new Error(data.error || "작업 실패"); return data; };
  const act = (id: string, permanent: boolean) => void run(async () => {
    if (permanent && !window.confirm("원본 영상과 자막도 영구 삭제됩니다. 되돌릴 수 없습니다. 삭제할까요?")) return;
    await request("/api/library/trash", { method: permanent ? "DELETE" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, confirm: permanent ? "PERMANENT_DELETE" : undefined }) });
    await refresh(); toast(permanent ? "영구 삭제했습니다" : "영상과 관련 정보를 복원했습니다", "success");
  });
  return <section className="card"><div className="card-header"><div><h2 className="card-title">백업·복원·휴지통</h2><p className="card-desc">일반 삭제는 파일을 보존합니다. 영구 삭제하기 전까지 복원할 수 있습니다.</p></div></div>
    <div className="card-body stack">
      {rows.length ? <ul className="trash-list">{rows.map(item => (
        <li key={item.id} className="trash-item">
          <ItemThumbnail className="trash-thumb" src={item.thumbnail} />
          <div className="trash-item-details">
            <strong>{item.title}</strong>
            <small>{[item.personName, new Date(item.deletedAt).toLocaleDateString("ko-KR")].filter(Boolean).join(" · ")}</small>
          </div>
          <div className="btn-group">
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(item.id, false)}>복원</button>
            <button className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={() => act(item.id, true)}>영구 삭제</button>
          </div>
        </li>
      ))}</ul> : <p>휴지통이 비어 있습니다. 숨긴 영상은 시크릿 모드에서만 표시됩니다.</p>}
      {session.role === "ADMIN" && <>
        <p>DB는 하루 간격으로 자동 백업합니다. DB 백업에는 계정·목록·착장 사진이 포함되며, 영상 원본·프로필 사진·자막 파일은 별도 보관해야 합니다.</p>
        <button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { const data = await request("/api/library/backup", { method: "POST" }); setNotice(`백업 완료: ${data.backup.name}`); })}>지금 DB 백업</button>
        <label className="field"><span className="field-label">DB 백업 검사 후 복원 예약</span><input type="file" accept=".db,.sqlite,.sqlite3" disabled={busy} onChange={event => { const file = event.target.files?.[0]; setRestore(null); if (file) void run(async () => { const body = new FormData(); body.set("file", file); const data: Restore = await request("/api/library/restore", { method: "POST", body }); setRestore(data); setNotice("백업 파일 무결성 검사를 통과했습니다."); }); }} /></label>
        {restore && <div className="alert alert-warning"><div className="alert-body"><p>복원할 계정 {restore.counts.User}개 · 영상 {restore.counts.Media}개 · 이어보기 {restore.counts.WatchProgress}개</p><p>예약 후 서버를 완전히 종료하고 npm run dev로 다시 실행하면 복원합니다. 현재 DB는 교체 전에 다시 백업합니다. 영상 원본은 덮어쓰지 않습니다.</p><button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { if (!window.confirm("이 백업으로 다음 서버 시작 때 DB를 복원할까요? 현재 DB는 먼저 백업됩니다.")) return; await request("/api/library/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: restore.id, confirm: "RESTORE_ON_RESTART" }) }); setNotice("복원을 예약했습니다. 서버를 완전히 종료한 뒤 다시 실행하세요."); setRestore(null); })}>다음 시작 시 복원 예약</button></div></div>}
      </>}
      {notice && <p role="status">{notice}</p>}
    </div>
  </section>;
}
