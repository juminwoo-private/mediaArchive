"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useDownloads, refreshDownloads } from "@/lib/use-downloads";
import { formatFileSize } from "@/lib/format-file-size";
import { sortTasks, type TaskView } from "@/lib/work-center";
import InstantQueuePanel from "./InstantQueue";
import Icon from "./Icon";
import styles from "./WorkCenter.module.css";

const labels = { running: "진행 중", queued: "대기", failed: "확인 필요", done: "완료", canceled: "취소", idle: "대기 중" };
const status = { RUNNING: "running", QUEUED: "queued", FAILED: "failed", DONE: "done", CANCELED: "canceled" } as const;
const filters = ["전체", "진행 중", "확인 필요"] as const;

export default function WorkCenterDialog({
  onClose,
  onActiveTasksChange,
}: {
  onClose: () => void;
  onActiveTasksChange?: (count: number) => void;
}) {
  const { jobs, paused, storageProblem, storage, loaded } = useDownloads(true, false, "full");
  const dialog = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] = useState<string>("전체");
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      let delay = 15000;
      try {
        if (document.hidden) return;
        const res = await fetch("/api/work-center", { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw Error();
        const list: TaskView[] = await res.json();
        if (controller.signal.aborted) return;
        setTasks(list);
        setError(false);
        onActiveTasksChange?.(list.filter(item => ["running", "queued"].includes(item.state)).length);
        if (list.some(item => ["running", "queued"].includes(item.state))) delay = 3500;
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(load, delay); }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [refresh, onActiveTasksChange]);

  async function retry(job: TaskView) {
    if (pending || !job.retry) return;
    setPending(job.id);
    setNotice("");
    try {
      const res = await fetch(job.retry, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job.id }) });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setNotice(body?.error ?? "다시 시도할 수 없습니다.");
      } else {
        setNotice("다시 시도했습니다.");
        if (job.retry.startsWith("/api/downloads/")) await refreshDownloads();
      }
    } catch { setNotice("서버 연결을 확인하세요."); }
    finally { setPending(""); setRefresh(r => r + 1); }
  }

  const storageWarning = storage?.reachable === false ? "저장소 연결 끊김" : storage?.lowSpace ? "공간 부족"
    : storage?.slow ? "응답 지연" : "";
  const downloads: TaskView[] = jobs.map(j => {
    const runningStage = j.status === "RUNNING"
      ? (j.stage ?? (j.progress >= 100 ? "finalizing" : "downloading"))
      : null;
    const label = runningStage === "merging" ? "다운로드 · 병합 중"
      : runningStage === "transferring" ? "다운로드 · 저장소 이동 중"
      : runningStage === "finalizing" ? "다운로드 · 마무리 중"
      : "다운로드";
    const progress = j.status === "RUNNING" && (runningStage === "downloading" || runningStage === "transferring")
      ? j.progress
      : undefined;
    return {
      id: "download:" + j.id, label, detail: j.title || "제목 확인 중", time: Date.parse(j.createdAt),
      href: j.mediaId && j.status === "DONE" ? "/play/" + j.mediaId : "/downloads",
      state: status[j.status], progress,
      retry: j.status === "FAILED" ? "/api/downloads/" + j.id : undefined,
    };
  });
  const all = [...downloads, ...(tasks ?? [])].sort(sortTasks);
  const list = all.filter(t => filter === "전체" || (filter === "진행 중" ? ["running", "queued"].includes(t.state) : t.state === "failed"));

  return (
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="work-heading" onClose={onClose}
      onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className={styles.body}>
        <header><h2 id="work-heading">작업 센터</h2>
          <button className="icon-btn" aria-label="작업 새로고침" onClick={() => { setRefresh(r => r + 1); void refreshDownloads(); }}><Icon name="refresh" size={17} /></button>
          <button className="icon-btn" aria-label="닫기" onClick={() => dialog.current?.close()}><Icon name="x" size={20} /></button>
        </header>
        <div className={styles.filters}>{filters.map(f => <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
        <div className={styles.list} onClick={event => {
          if (event.target instanceof Element && event.target.closest("a[href]")) dialog.current?.close();
        }}>
          {storage && <p className={styles.storage} data-warning={!!storageWarning}>
            <strong>{storage.network ? "NAS" : "저장소"}</strong> · {storageWarning || (storage.reachable ? "연결됨" : "상태 미확인")}
            {storage.disk && " · " + formatFileSize(storage.disk.freeBytes) + " 남음"}
          </p>}
          <InstantQueuePanel />
          {(paused || storageProblem) && <p>{storageProblem || "다운로드가 일시 정지되었습니다."}</p>}
          {error && <p role="alert">백그라운드 작업을 확인할 수 없습니다.</p>}
          {notice && <p role="status">{notice}</p>}
          {(!loaded || (!tasks && !error)) && <p>작업을 확인하고 있어요.</p>}
          {loaded && tasks && !list.length && <p>해당하는 작업이 없습니다.</p>}
          {list.map(t => <div key={t.id} className={styles.row} data-state={t.state}>
            <Link href={t.href} onClick={() => dialog.current?.close()}>
              <strong>{t.label}</strong> <small>{labels[t.state]} {t.progress !== undefined && Math.floor(t.progress) + "%"}</small>
              {t.detail && <span>{t.detail}</span>}
              {t.diagnostic && <span>{t.diagnostic}</span>}
              {t.progress !== undefined && <progress max="100" value={t.progress} aria-label={t.label + " 진행률"} />}
              {t.time && <time>{new Date(t.time).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>}
            </Link>
            {t.retry && <button className="btn btn-secondary btn-sm" disabled={!!pending} onClick={() => void retry(t)}>{pending === t.id ? "요청 중" : "재시도"}</button>}
          </div>)}
        </div>
        <footer><Link href="/downloads" onClick={() => dialog.current?.close()}>다운로드 관리 ↗</Link>
          <small>서버 작업은 최근 실행 기준</small></footer>
      </div>
    </dialog>
  );
}
