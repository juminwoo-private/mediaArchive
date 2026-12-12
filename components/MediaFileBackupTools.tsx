"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import type { MediaBackupStatus } from "@/lib/media-backup-service";

const endpoint = "/api/library/file-backup";
const dateLabel = (value: string | null | undefined) => value ? new Date(value).toLocaleString("ko-KR") : "기록 없음";

export default function MediaFileBackupTools() {
  const [status, setStatus] = useState<MediaBackupStatus | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const destination = draft ?? status?.destination ?? "";
  const running = status?.running ?? false;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (controller.signal.aborted || document.hidden) return;
      timer = setTimeout(() => { void refresh(); }, delay);
    };
    const refresh = async () => {
      if (controller.signal.aborted || document.hidden) return;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const next = await response.json().catch(() => null) as MediaBackupStatus | null;
        if (!response.ok || !next) throw new Error();
        if (controller.signal.aborted) return;
        setStatus(next);
        setLoadError(false);
        scheduleNext(next.running ? 2500 : 30_000);
      } catch {
        if (!controller.signal.aborted) {
          setLoadError(true);
          scheduleNext(30_000);
        }
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (timer) { clearTimeout(timer); timer = undefined; }
      } else {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    void refresh();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const request = async (method: "PUT" | "POST", folder?: string) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, folder === undefined ? { method } : {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: folder }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "파일 백업 요청에 실패했습니다.");
      setStatus(data);
      if (method === "PUT") setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "파일 백업 요청에 실패했습니다.");
    } finally { setBusy(false); }
  };

  const progress = status?.progress;
  const configured = Boolean(status?.destination);
  const changed = destination.trim() !== (status?.destination ?? "");

  return (
    <section className="card" id="media-file-backup" aria-labelledby="media-file-backup-title">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="media-file-backup-title"><Icon name="hardDrive" size={18} /> 영상·사진·자막 백업</h2>
          <p className="card-desc">서버가 실행 중이면 하루 간격으로 새 파일과 변경된 파일을 별도 저장소에 복사합니다.</p>
        </div>
      </div>
      <div className="card-body stack">
        <form className="stack" onSubmit={event => { event.preventDefault(); void request("PUT", destination.trim()); }}>
          <label className="field">
            <span className="field-label">백업 대상 폴더</span>
            <input className="input-field" value={destination} onChange={event => setDraft(event.target.value)} disabled={busy || running || !status}
              aria-describedby="media-file-backup-hint" placeholder={String.raw`E:\MediaArchiveBackup 또는 \\NAS2\Backup`} />
            <span className="field-hint" id="media-file-backup-hint">서버에서 접근할 수 있는 별도 디스크나 NAS의 폴더를 지정하세요. 숨긴 영상과 휴지통의 파일도 포함됩니다.</span>
          </label>
          <div className="btn-group" style={{ flexWrap: "wrap" }}>
            <button type="submit" className="btn btn-primary" disabled={busy || running || !status || !changed || !destination.trim()}>백업 폴더 저장</button>
            <button type="button" className="btn btn-secondary" disabled={busy || running || !configured || changed} onClick={() => void request("POST")}>지금 파일 백업</button>
            {configured && <button type="button" className="btn btn-ghost" disabled={busy || running} onClick={() => void request("PUT", "")}>자동 백업 끄기</button>}
          </div>
        </form>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {loadError && <p className="alert alert-warning" role="status">백업 상태를 불러오지 못했습니다. 잠시 뒤 다시 확인합니다.</p>}
        <p role="status">{running ? "파일 백업 중…" : busy ? "백업 요청 처리 중…" : status ? (configured ? "자동 백업 켜짐" : "자동 백업 꺼짐") : "백업 상태 확인 중…"}</p>
        {configured && <>
          <dl className="storage-stats">
            <div><dt>마지막 성공</dt><dd>{dateLabel(status?.lastSuccess)}</dd></div>
            <div><dt>{running ? "아직 확인할 파일" : "미백업 파일"}</dt><dd>{progress ? `${progress.pending.toLocaleString("ko-KR")}개` : "확인 전"}</dd></div>
          </dl>
          {progress && <p className="field-hint">
            {running ? "이번 작업" : `마지막 검사 ${dateLabel(status?.lastAttempt)}`} · 새 사본 {progress.copied.toLocaleString("ko-KR")}개
            {progress.failed > 0 && ` · 실패 ${progress.failed.toLocaleString("ko-KR")}개`}
            {progress.unreadableFolders > 0 && ` · 읽지 못한 자막 폴더 ${progress.unreadableFolders.toLocaleString("ko-KR")}개`}
          </p>}
          {status?.error && <p className="alert alert-warning" role="status">{status.error}</p>}
          <p className="field-hint" style={{ overflowWrap: "anywhere" }}>
            백업 위치 <code>{status?.backupFolder}</code>. 복원할 때는 <code>manifest.json</code>에서 원래 경로와 사본 위치를 확인하세요.
          </p>
        </>}
      </div>
    </section>
  );
}
