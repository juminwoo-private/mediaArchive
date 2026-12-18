"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import Link from "next/link";
import { refreshDownloads, useDownloads } from "@/lib/use-downloads";
import type { DownloadStage } from "@/lib/downloader";
import { useToast } from "@/components/Toast";

interface UpgradeToLocalButtonProps {
  mediaId: string;
  compact?: boolean;
  label?: string;
}

/**
 * 링크 전용 영상을 서버 로컬 파일로 다운로드(업그레이드)하는 버튼.
 * 기존 댓글·즐겨찾기·마커·가사·재생목록 연결을 그대로 유지한 채 filePath만 채운다.
 */
export default function UpgradeToLocalButton({ mediaId, compact = false, label = "파일로 소장" }: UpgradeToLocalButtonProps) {
  const router = useRouter();
  const toast = useToast();
  const { jobs } = useDownloads(true, false, "full");
  const activeJob = jobs.find(j => (j.status === "QUEUED" || j.status === "RUNNING") && j.mediaId === mediaId);
  const [downloading, setDownloading] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [queued, setQueued] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [streamStage, setStreamStage] = useState<DownloadStage | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const unmountedRef = useRef(false);
  const isDownloading = downloading || Boolean(activeJob);
  const effectiveJobId = jobId ?? activeJob?.id ?? null;
  const effectiveQueued = activeJob ? activeJob.status === "QUEUED" : queued;
  const effectiveProgress = activeJob ? Math.round(activeJob.progress) : (progress ?? 0);
  const effectiveStage = activeJob?.stage ?? streamStage;

  // 페이지를 떠나면 진행률 받기만 멈춘다. 다운로드는 서버에서 끝까지 이어지고, 취소는 취소 버튼(DELETE)으로만 한다
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      abortRef.current?.abort();
    };
  }, [mediaId]);

  const handleCancel = async () => {
    if (!effectiveJobId) return;
    setCanceling(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/redownload?job=${encodeURIComponent(effectiveJobId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await refreshDownloads();
    } catch {
      toast("취소 요청을 전달하지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      if (!unmountedRef.current) setCanceling(false);
    }
  };

  const handleUpgrade = async () => {
    if (isDownloading) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setJobId(null);
    setDownloading(true);
    setCanceling(false);
    setProgress(0);
    setStreamStage(null);
    setQueued(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/redownload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quality: "best" }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `다운로드 요청에 실패했습니다 (${res.status})`);
      }

      setJobId(res.headers.get("X-Download-Job"));
      void refreshDownloads();
      if (!res.body) {
        throw new Error("서버 응답 스트림을 읽을 수 없습니다.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let succeeded = false;
      let canceled = false;

      const handlePayloadLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        const payload = JSON.parse(line) as { status?: string; stage?: DownloadStage | null; progress?: number; success?: boolean; canceled?: boolean; error?: string };
        setQueued(payload.status === "QUEUED");
        setStreamStage(payload.stage ?? null);
        if (typeof payload.progress === "number") {
          setProgress(Math.max(0, Math.min(100, Math.round(payload.progress))));
        }
        if (payload.canceled) {
          canceled = true;
          return;
        }
        if (payload.error) {
          throw new Error(payload.error);
        }
        if (payload.success) {
          succeeded = true;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          handlePayloadLine(raw);
          if (canceled) break;
        }
        if (canceled) break;
      }

      if (!canceled && buffer.trim()) {
        handlePayloadLine(buffer);
      }

      if (canceled) {
        if (!unmountedRef.current) {
          toast("소장 다운로드를 취소했습니다.", "info");
        }
        return;
      }

      if (!succeeded) {
        throw new Error("다운로드가 완료되지 않았습니다.");
      }

      toast("파일로 소장 완료! 로컬 플레이어로 전환합니다.", "success");
      router.refresh();
    } catch (error: unknown) {
      const isAborted = (error instanceof DOMException && error.name === "AbortError");
      if (isAborted) {
        if (!unmountedRef.current) {
          toast("소장 다운로드를 취소했습니다.", "info");
        }
      } else if (!unmountedRef.current) {
        toast(error instanceof Error ? error.message : "파일로 소장하지 못했습니다.", "error");
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (!unmountedRef.current) {
        setDownloading(false);
        setCanceling(false);
        setProgress(null);
        setStreamStage(null);
      }
    }
  };

  const stageLabel = effectiveStage === "merging" ? "영상·음성 병합 중"
    : effectiveStage === "transferring" ? `저장소 이동 중 ${effectiveProgress}%`
    : effectiveStage === "finalizing" ? "마무리 중..."
    : `소장 다운로드 중 ${effectiveProgress}%`;

  if (isDownloading) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
        <button
          type="button"
          className={`btn btn-secondary${compact ? " btn-sm" : ""}`}
          disabled
          title="소장 다운로드를 진행하고 있습니다. 페이지를 떠나도 다운로드는 계속됩니다"
        >
          <span className="spinner" />
          {canceling ? "취소 중..." : effectiveQueued ? "다운로드 대기 중" : stageLabel}
        </button>
        <button
          type="button"
          className={`btn btn-ghost${compact ? " btn-sm" : ""}`}
          onClick={handleCancel}
          disabled={canceling || !effectiveJobId}
          title="진행 중인 소장 다운로드를 취소합니다"
        >
          <Icon name="x" size={compact ? 14 : 16} />
          취소
        </button>
        <Link href="/downloads" className="btn btn-ghost btn-sm">다운로드 목록</Link>
      </span>
    );
  }

  return (
    <button
      type="button"
      className={`btn btn-secondary${compact ? " btn-sm" : ""}`}
      onClick={handleUpgrade}
      title="원본 영상을 내 PC에 파일로 내려받아 4컷·착장·자동자막·오프라인 재생을 사용합니다"
    >
      <Icon name="download" size={compact ? 15 : 17} />
      {label}
    </button>
  );
}
