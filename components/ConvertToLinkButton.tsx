"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import ConvertToLinkConfirm from "@/components/ConvertToLinkConfirm";
import { useToast } from "@/components/Toast";
import { useClearPersistentPlayer } from "@/components/PersistentPlayer";
import { formatFileSize } from "@/lib/format-file-size";

interface ConvertToLinkButtonProps {
  mediaId: string;
  fileSize?: number | null;
  compact?: boolean;
  /** "menu": 버튼 없이 requestConvertToLink(mediaId)가 보낸 요청으로만 확인 창을 연다 (재생 화면 더보기 메뉴) */
  trigger?: "button" | "menu";
  onConverted?: (media: { thumbnailPath?: string | null }) => void;
}

const REQUEST_EVENT = "convert-to-link-request";

/** 더보기 메뉴처럼 다른 곳에서 링크로 전환 확인 창을 연다. trigger="menu"인 ConvertToLinkButton이 받는다. */
export function requestConvertToLink(mediaId: string) {
  window.dispatchEvent(new CustomEvent<string>(REQUEST_EVENT, { detail: mediaId }));
}

/**
 * 로컬에 저장된 영상 파일만 삭제하고 원본 URL 기반 링크 스트리밍 모드로 전환하는 버튼.
 * 정말 진행할지 묻는 확인 창(ConvertToLinkConfirm)을 거친 뒤 실행하며, 댓글·즐겨찾기·마커·챕터·가사·재생목록·조회수는 유지한다.
 */
export default function ConvertToLinkButton({
  mediaId,
  fileSize,
  compact = false,
  trigger = "button",
  onConverted,
}: ConvertToLinkButtonProps) {
  const router = useRouter();
  const toast = useToast();
  const clearPersistentPlayer = useClearPersistentPlayer();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);

  useEffect(() => {
    if (trigger !== "menu") return;
    const open = (event: Event) => {
      if ((event as CustomEvent<string>).detail === mediaId) setConfirmOpen(true);
    };
    window.addEventListener(REQUEST_EVENT, open);
    return () => window.removeEventListener(REQUEST_EVENT, open);
  }, [trigger, mediaId]);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    let restorePlayer: (() => void) | undefined;
    try {
      // 재생 중인 <video> 스트림을 먼저 내려 Windows 파일 잠금(EBUSY/EPERM)을 예방한다
      restorePlayer = clearPersistentPlayer?.([mediaId]);
      if (restorePlayer) await new Promise(resolve => setTimeout(resolve, 120));

      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/convert-to-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "CONVERT_TO_LINK" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        restorePlayer?.();
        toast(data.error || "링크로 전환하지 못했습니다.", "error");
        return;
      }

      const freedBytes = typeof data.freedBytes === "number" ? data.freedBytes : 0;
      setConfirmOpen(false);
      toast(
        `링크 재생으로 전환했습니다.${freedBytes > 0 ? ` (${formatFileSize(freedBytes)} 확보)` : ""}${data.remainingFiles ? ` 로컬 파일 ${data.remainingFiles}개는 디스크에 남았습니다.` : ""}`,
        data.remainingFiles ? "info" : "success",
      );
      onConverted?.(data.media ?? {});
      router.refresh();
    } catch (error: unknown) {
      restorePlayer?.();
      toast(error instanceof Error ? error.message : "링크로 전환하지 못했습니다.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {trigger === "button" && (
        <button
          type="button"
          className={`btn btn-ghost${compact ? " btn-sm" : ""}`}
          onClick={() => setConfirmOpen(true)}
          title="PC의 영상 파일을 삭제하고 원본 링크 스트리밍 모드로 전환합니다"
        >
          <Icon name="link" size={compact ? 15 : 17} />
          링크로 전환
        </button>
      )}

      {confirmOpen && typeof document !== "undefined" && (
        <ConvertToLinkConfirm count={1} fileSize={fileSize} busy={busy} onConfirm={() => void handleConfirm()} onClose={closeConfirm} />
      )}
    </>
  );
}
