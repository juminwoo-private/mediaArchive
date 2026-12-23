"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatFileSize } from "@/lib/format-file-size";
import { getFriendlyErrorMessage } from "@/lib/download-errors";
import { QUALITY_OPTIONS } from "@/lib/media-form";
import { refreshDownloads, type DownloadJobView } from "@/lib/use-downloads";

const STATUS_LABELS: Record<DownloadJobView["status"], string> = {
  QUEUED: "대기 중",
  RUNNING: "다운로드 중",
  DONE: "완료",
  FAILED: "실패",
  CANCELED: "취소됨",
};

const qualityLabel = (value: string) => QUALITY_OPTIONS.find(o => o.value === value)?.label ?? value;

interface DownloadListProps {
  jobs: DownloadJobView[];
  /** 영상 추가 화면처럼 좁은 곳에서는 작업 버튼만 간단히 */
  compact?: boolean;
}

/** 다운로드 대기열 목록 — 진행률, 대기 순서·맨 앞으로, 취소·다시 시도·삭제, 완료 시 바로 재생 */
export default function DownloadList({ jobs, compact = false }: DownloadListProps) {
  const toast = useToast();
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  if (confirmingCancelId && !jobs.some(j => j.id === confirmingCancelId && j.status === "RUNNING")) {
    setConfirmingCancelId(null);
  }
  // 대기열은 추가 시각이 이른 것부터 받으므로, 받는 중 → 대기(받을 순서대로) → 끝난 작업(최근 순)으로 보여 준다
  const queued = jobs.filter(j => j.status === "QUEUED").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const queueOrder = new Map(queued.map((j, index) => [j.id, index + 1]));
  const ordered = [
    ...jobs.filter(j => j.status === "RUNNING"),
    ...queued,
    ...jobs.filter(j => j.status !== "RUNNING" && j.status !== "QUEUED"),
  ];

  const act = async (job: DownloadJobView, method: "POST" | "PATCH" | "DELETE", message: string) => {
    if (pendingIds.has(job.id)) return;
    setPendingIds(prev => new Set(prev).add(job.id));
    try {
      const res = await fetch(`/api/downloads/${job.id}`, { method }).catch(() => null);
      if (!res?.ok) {
        const data = await res?.json().catch(() => null);
        toast(data?.error ?? "작업을 처리하지 못했습니다.", "error");
        return;
      }
      toast(message, "success");
      await refreshDownloads();
    } finally {
      setPendingIds(prev => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
      setConfirmingCancelId(current => (current === job.id ? null : current));
    }
  };

  return (
    <ul className={`download-list${compact ? " is-compact" : ""}`}>
      {ordered.map(job => {
        const active = job.status === "QUEUED" || job.status === "RUNNING";
        const name = job.title || job.url;
        const position = queueOrder.get(job.id);
        const isPending = pendingIds.has(job.id);
        const runningStage = job.status === "RUNNING"
          ? (job.stage ?? (job.progress >= 100 ? "finalizing" : "downloading"))
          : null;
        const statusText = runningStage === "merging" ? "영상·음성 병합 중"
          : runningStage === "transferring" ? "저장소로 이동 중"
          : runningStage === "finalizing" ? "마무리 중"
          : STATUS_LABELS[job.status];
        const stageNote = runningStage === "merging" ? "영상·음성 합치는 중..."
          : runningStage === "transferring" ? (job.progress > 0 ? `${job.progress.toFixed(1)}%` : "저장소로 옮기는 중...")
          : runningStage === "finalizing" ? "등록 마무리 중..."
          : `${job.progress.toFixed(1)}%`;
        const showDeterminate = (runningStage === "downloading" || runningStage === "transferring") && job.progress > 0;
        return (
          <li key={job.id} className={`download-item is-${job.status.toLowerCase()}`}>
            <span className="download-thumb">
              {job.thumbnailUrl ? <Image src={job.thumbnailUrl} alt="" fill unoptimized referrerPolicy="no-referrer" /> : (
                <span className="thumb-placeholder"><Icon name="film" size={18} strokeWidth={1.5} /></span>
              )}
            </span>
            <div className="download-body">
              <p className="download-title" title={name}>{name}</p>
              <p className="download-meta">
                <span className={`status-badge is-${job.status.toLowerCase()}`}>{statusText}</span>
                {position && <span>{position === 1 ? "다음 차례" : `${position}번째`}</span>}
                <span>{qualityLabel(job.quality)}</span>
                {job.totalBytes ? <span>{formatFileSize(job.totalBytes)}</span> : null}
                {job.status === "RUNNING" && <span className="download-percent">{stageNote}</span>}
              </p>
              {job.status === "RUNNING" && (
                <div
                  className={showDeterminate ? "progress" : "progress is-indeterminate"}
                  role="progressbar"
                  aria-label={`${name} ${statusText}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={showDeterminate ? Math.round(job.progress) : undefined}
                >
                  <div className="progress-bar" style={showDeterminate ? { width: `${job.progress}%` } : undefined} />
                </div>
              )}
              {job.status === "FAILED" && job.error && <p className="download-error">{getFriendlyErrorMessage(job.error)}</p>}
            </div>
            <div className="download-actions">
              {job.status === "DONE" && job.mediaId && (
                <Link href={`/play/${job.mediaId}`} className="btn btn-primary btn-sm">
                  <Icon name="play" size={14} />
                  재생
                </Link>
              )}
              {(job.status === "FAILED" || job.status === "CANCELED") && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isPending}
                  onClick={() => act(job, "POST", "다시 대기열에 넣었습니다.")}
                >
                  <Icon name="refresh" size={14} />
                  다시 시도
                </button>
              )}
              {position && position > 1 && (
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  disabled={isPending}
                  onClick={() => act(job, "PATCH", "다음 차례로 올렸습니다.")}
                  aria-label={`${name} 맨 앞으로`}
                  title="맨 앞으로"
                >
                  <Icon name="arrowUp" size={15} />
                </button>
              )}
              {active ? (
                job.status === "RUNNING" ? (
                  confirmingCancelId === job.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={isPending}
                        onClick={() => act(job, "DELETE", "다운로드를 취소했습니다.")}
                      >
                        취소 확인
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isPending}
                        onClick={() => setConfirmingCancelId(null)}
                      >
                        유지
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-sm"
                      disabled={isPending}
                      onClick={() => setConfirmingCancelId(job.id)}
                    >
                      <Icon name="x" size={14} />
                      취소
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    disabled={isPending}
                    onClick={() => act(job, "DELETE", "다운로드를 취소했습니다.")}
                  >
                    <Icon name="x" size={14} />
                    취소
                  </button>
                )
              ) : !compact && (
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  disabled={isPending}
                  onClick={() => act(job, "DELETE", "목록에서 지웠습니다.")}
                  aria-label={`${name} 목록에서 지우기`}
                  title="목록에서 지우기"
                >
                  <Icon name="trash" size={15} />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
