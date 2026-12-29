"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useDownloads, refreshDownloads } from "@/lib/use-downloads";
import { formatFileSize } from "@/lib/format-file-size";
import { sortTasks, type TaskView } from "@/lib/work-center";
import type { WorkCenterNewsItem } from "@/lib/work-center-feed";
import InstantQueuePanel from "./InstantQueue";
import Icon from "./Icon";
import styles from "./WorkCenter.module.css";

const labels = { running: "진행 중", queued: "대기", failed: "확인 필요", done: "완료", canceled: "취소", idle: "대기 중" };
const status = { RUNNING: "running", QUEUED: "queued", FAILED: "failed", DONE: "done", CANCELED: "canceled" } as const;
const filters = ["전체", "진행 중", "확인 필요"] as const;
const newsKindLabels: Record<WorkCenterNewsItem["kind"], string> = {
  "artist-new": "새 영상",
  "stage-missing": "미보유 무대",
  "collection-review": "검토 대기",
};

export default function WorkCenterDialog({
  onClose,
  onActiveTasksChange,
  unreadNews = 0,
  onUnreadChange,
}: {
  onClose: () => void;
  onActiveTasksChange?: (count: number) => void;
  unreadNews?: number;
  onUnreadChange?: (count: number) => void;
}) {
  const { jobs, paused, storageProblem, storage, loaded } = useDownloads(true, false, "full");
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"news" | "work">(() =>
    unreadNews > 0 && !jobs.some(j => j.status === "RUNNING" || j.status === "QUEUED" || j.status === "FAILED")
      ? "news"
      : "work",
  );
  const [filter, setFilter] = useState<string>("전체");
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");
  const [newsItems, setNewsItems] = useState<WorkCenterNewsItem[] | null>(null);
  const [newsError, setNewsError] = useState(false);
  const [newsRefresh, setNewsRefresh] = useState(0);
  const [markingRead, setMarkingRead] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/work-center/feed", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw Error();
        return res.json() as Promise<{ items?: WorkCenterNewsItem[]; unreadCount?: number }>;
      })
      .then(data => {
        if (controller.signal.aborted) return;
        const items = Array.isArray(data.items) ? data.items : [];
        setNewsItems(items);
        setNewsError(false);
        onUnreadChange?.(typeof data.unreadCount === "number" ? data.unreadCount : items.filter(i => i.unread).length);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNewsError(true);
      });
    return () => controller.abort();
  }, [newsRefresh, onUnreadChange]);

  async function markNewsRead(payload: { ids?: string[]; all?: boolean }) {
    if (markingRead) return;
    setMarkingRead(true);
    try {
      const res = await fetch("/api/work-center/feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setNewsError(true);
        return;
      }
      const data = await res.json() as { items?: WorkCenterNewsItem[]; unreadCount?: number };
      if (Array.isArray(data.items)) setNewsItems(data.items);
      if (typeof data.unreadCount === "number") onUnreadChange?.(data.unreadCount);
      setNewsError(false);
    } catch {
      setNewsError(true);
    }
    finally { setMarkingRead(false); }
  }

  function handleNewsClick(item: WorkCenterNewsItem) {
    if (item.unread) {
      setNewsItems(prev => prev?.map(entry => (entry.id === item.id ? { ...entry, unread: false } : entry)) ?? prev);
      const remaining = Math.max(0, (newsItems?.filter(entry => entry.unread && entry.id !== item.id).length) ?? 0);
      onUnreadChange?.(remaining);
      void fetch("/api/work-center/feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [item.id] }),
        keepalive: true,
      }).catch(() => {});
    }
    dialog.current?.close();
  }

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
  const dialogUnread = newsItems ? newsItems.filter(item => item.unread).length : unreadNews;
  const activeWorkCount = all.filter(item => ["running", "queued"].includes(item.state)).length;

  return (
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="work-heading" onClose={onClose}
      onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className={styles.body}>
        <header><h2 id="work-heading">{tab === "news" ? "내 소식" : "작업 센터"}</h2>
          <button
            className="icon-btn"
            aria-label={tab === "news" ? "소식 새로고침" : "작업 새로고침"} title={tab === "news" ? "소식 새로고침" : "작업 새로고침"}
            onClick={() => {
              if (tab === "news") setNewsRefresh(r => r + 1);
              else { setRefresh(r => r + 1); void refreshDownloads(); }
            }}
          >
            <Icon name="refresh" size={17} />
          </button>
          <button className="icon-btn" aria-label="닫기" title="닫기" onClick={() => dialog.current?.close()}><Icon name="x" size={20} /></button>
        </header>
        <div className={styles.tabs} role="tablist" aria-label="알림 보기 전환">
          <button
            type="button"
            role="tab"
            id="work-tab-news"
            aria-selected={tab === "news"}
            className={styles.tabBtn}
            onClick={() => setTab("news")}
          >
            <span>내 소식</span>
            {dialogUnread > 0 && <b className={styles.tabBadge}>{dialogUnread}</b>}
          </button>
          <button
            type="button"
            role="tab"
            id="work-tab-work"
            aria-selected={tab === "work"}
            className={styles.tabBtn}
            onClick={() => setTab("work")}
          >
            <span>작업</span>
            {activeWorkCount > 0 && <b className={styles.tabBadge}>{activeWorkCount}</b>}
          </button>
        </div>
        {tab === "news" ? (
          <div className={styles.list} role="tabpanel" aria-labelledby="work-tab-news">
            {dialogUnread > 0 && (
              <div className={styles.newsActions}>
                <span>읽지 않은 소식 {dialogUnread}건</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={markingRead}
                  onClick={() => void markNewsRead({ all: true })}
                >
                  {markingRead ? "처리 중…" : "모두 읽음"}
                </button>
              </div>
            )}
            {newsError && (
              <div className={styles.newsError} role="alert">
                <p>소식을 불러오지 못했습니다. 작업 탭은 정상 이용할 수 있습니다.</p>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNewsRefresh(r => r + 1)}>
                  다시 불러오기
                </button>
              </div>
            )}
            {!newsError && newsItems === null && <p>개인 소식을 확인하고 있어요.</p>}
            {!newsError && newsItems && newsItems.length === 0 && (
              <p>관심 가수의 새 소식이나 확인된 미보유 무대가 아직 없습니다.</p>
            )}
            {newsItems?.map(item => (
              <div key={item.id} className={styles.row} data-unread={item.unread ? "true" : undefined}>
                <Link href={item.href} onClick={() => handleNewsClick(item)}>
                  <div className={styles.newsHead}>
                    <span className={styles.newsKind}>{newsKindLabels[item.kind]}</span>
                    {item.unread && <span className={styles.unreadDot} aria-label="읽지 않음" />}
                    <strong>{item.title}</strong>
                  </div>
                  {item.detail && <span>{item.detail}</span>}
                  {item.time > 0 && (
                    <time>{new Date(item.time).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
                  )}
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className={styles.filters}>{filters.map(f => <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
            <div className={styles.list} role="tabpanel" aria-labelledby="work-tab-work" onClick={event => {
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
          </>
        )}
        <footer><Link href={tab === "news" ? "/discover/stages" : "/downloads"} onClick={() => dialog.current?.close()}>{tab === "news" ? "무대 도감 바로가기 ↗" : "다운로드 관리 ↗"}</Link>
          <small>{tab === "news" ? "계정별 읽음 상태 저장" : "서버 작업은 최근 실행 기준"}</small></footer>
      </div>
    </dialog>
  );
}
