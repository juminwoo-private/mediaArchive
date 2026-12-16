"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { privacyRequest } from "@/lib/privacy-request";

export default function MediaVisibilityButton({ mediaId, isHidden = false, leavePage = false, iconOnly = false }: { mediaId: string; isHidden?: boolean; leavePage?: boolean; iconOnly?: boolean }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const label = isHidden ? "숨기기 해제" : "숨기기";
  const description = isHidden ? "일반 모드에서도 표시하도록 변경" : "시크릿 모드에서 등록자와 관리자만 볼 수 있도록 숨기기";
  const [showHint, setShowHint] = useState(false);
  const held = useRef(false);
  useEffect(() => {
    if (!showHint) return;
    const timer = window.setTimeout(() => setShowHint(false), 3000);
    return () => window.clearTimeout(timer);
  }, [showHint]);
  const toggle = async () => {
    setBusy(true);
    try {
      const { undo } = await privacyRequest(`/api/media/${mediaId}/visibility`, "PATCH", { isHidden: !isHidden });
      if (undo) {
        try { sessionStorage.setItem("archive-hide-undo", JSON.stringify({ undo, expires: Date.now() + 15000 })); } catch {}
      }
      try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch {}
      if (leavePage && !isHidden) window.location.replace("/");
      else window.location.reload();
    } catch (error) { toast((error as Error).message || "숨기기 설정을 변경하지 못했습니다", "error"); setBusy(false); }
  };
  if (iconOnly) {
    return (
      <button type="button" className="glass-icon-btn media-visibility-button" disabled={busy}
        aria-label={label} title={description}
        onPointerDown={() => { held.current = false; setShowHint(false); }}
        onContextMenu={event => {
          event.preventDefault();
          held.current = true;
          setShowHint(true);
        }}
        onBlur={() => setShowHint(false)}
        onClick={event => {
          if (held.current && event.detail > 0) return;
          void toggle();
        }}>
        {busy ? <span className="spinner" /> : <Icon name={isHidden ? "eye" : "eyeOff"} size={15} />}
        {showHint && <span className="visibility-hint" role="tooltip">{description}</span>}
      </button>
    );
  }
  return <button type="button" className="btn btn-ghost btn-sm media-visibility-button" disabled={busy} onClick={toggle}
    title={description}>
    {busy ? <span className="spinner" /> : <Icon name={isHidden ? "eye" : "eyeOff"} size={15} />}
    {label}
  </button>;
}
