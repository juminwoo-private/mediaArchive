"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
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
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const handleUpgrade = async () => {
    if (downloading) return;
    setDownloading(true);
    setProgress(0);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/redownload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quality: "best" }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `다운로드 요청에 실패했습니다 (${res.status})`);
      }

      if (!res.body) {
        throw new Error("서버 응답 스트림을 읽을 수 없습니다.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let succeeded = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          const payload = JSON.parse(line) as { progress?: number; success?: boolean; error?: string };
          if (typeof payload.progress === "number") {
            setProgress(Math.max(0, Math.min(100, Math.round(payload.progress))));
          }
          if (payload.error) {
            throw new Error(payload.error);
          }
          if (payload.success) {
            succeeded = true;
          }
        }
      }

      if (buffer.trim()) {
        const payload = JSON.parse(buffer.trim()) as { success?: boolean; error?: string };
        if (payload.error) throw new Error(payload.error);
        if (payload.success) succeeded = true;
      }

      if (!succeeded) {
        throw new Error("다운로드가 완료되지 않았습니다.");
      }

      toast("파일로 소장 완료! 로컬 플레이어로 전환합니다.", "success");
      router.refresh();
    } catch (error: unknown) {
      toast(error instanceof Error ? error.message : "파일로 소장하지 못했습니다.", "error");
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  return (
    <button
      type="button"
      className={`btn btn-secondary${compact ? " btn-sm" : ""}`}
      onClick={handleUpgrade}
      disabled={downloading}
      title="원본 영상을 내 PC에 파일로 내려받아 4컷·착장·자동자막·오프라인 재생을 사용합니다"
    >
      {downloading ? (
        <>
          <span className="spinner" />
          {progress !== null ? `소장 다운로드 중 ${progress}%` : "소장 다운로드 중..."}
        </>
      ) : (
        <>
          <Icon name="download" size={compact ? 15 : 17} />
          {label}
        </>
      )}
    </button>
  );
}
