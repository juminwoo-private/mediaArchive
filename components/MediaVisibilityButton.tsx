"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { privacyRequest } from "@/lib/privacy-request";

export default function MediaVisibilityButton({ mediaId, isHidden = false, leavePage = false }: { mediaId: string; isHidden?: boolean; leavePage?: boolean }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const toggle = async () => {
    setBusy(true);
    try {
      await privacyRequest(`/api/media/${mediaId}/visibility`, "PATCH", { isHidden: !isHidden });
      try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch {}
      if (leavePage && !isHidden) window.location.replace("/");
      else window.location.reload();
    } catch (error) { toast((error as Error).message || "숨기기 설정을 변경하지 못했습니다", "error"); setBusy(false); }
  };
  return <button type="button" className="btn btn-ghost btn-sm media-visibility-button" disabled={busy} onClick={toggle}
    title={isHidden ? "일반 모드에서도 표시하도록 변경" : "시크릿 모드에서 등록자와 관리자만 볼 수 있도록 숨기기"}>
    {busy ? <span className="spinner" /> : <Icon name={isHidden ? "eye" : "eyeOff"} size={15} />}
    {isHidden ? "숨기기 해제" : "숨기기"}
  </button>;
}
