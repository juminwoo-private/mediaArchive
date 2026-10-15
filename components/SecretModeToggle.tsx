"use client";

import { useState } from "react";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import Icon from "@/components/Icon";
import { privacyRequest } from "@/lib/privacy-request";

export default function SecretModeToggle({ mobile = false }: { mobile?: boolean }) {
  const session = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!session) return null;
  const enabled = Boolean(session.secretMode);
  const toggle = async () => {
    setBusy(true);
    try {
      await privacyRequest("/api/auth/secret-mode", "POST", { enabled: !enabled });
      try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch {}
      // 전체 문서를 교체해 이전 모드의 목록·재생 상태·클라이언트 캐시를 비운다.
      window.location.replace("/");
    } catch (error) { toast((error as Error).message || "모드를 변경하지 못했습니다", "error"); setBusy(false); }
  };
  return <button type="button" onClick={toggle} disabled={busy} aria-pressed={enabled}
    className={`${mobile ? "nav-drawer-item" : "btn btn-secondary btn-sm"} secret-mode-toggle${enabled ? " is-on" : ""}`}
    title="숨긴 영상은 시크릿 모드의 등록자와 관리자만 볼 수 있습니다">
    {busy ? <span className="spinner" /> : <Icon name={enabled ? "lock" : "eyeOff"} size={17} />}
    시크릿 {enabled ? "켜짐" : "모드"}
  </button>;
}
