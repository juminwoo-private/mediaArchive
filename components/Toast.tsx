"use client";

import { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import Icon, { type IconName } from "@/components/Icon";

type ToastType = "success" | "error" | "info";
interface ToastAction { label: string; run: () => void; }
interface ToastItem { id: number; message: string; type: ToastType; action?: ToastAction; }

const ToastContext = createContext<(msg: string, type?: ToastType, action?: ToastAction) => void>(() => {});

const ICONS: Record<ToastType, IconName> = {
  success: "checkCircle",
  error: "alertCircle",
  info: "info",
};

export function useToast() {
  return useContext(ToastContext);
}

export function undoAction(toast: ReturnType<typeof useToast>, undo: string | undefined, restored: () => void) {
  if (!undo) return;
  return {
    label: "실행 취소",
    run: async () => {
      const response = await fetch("/api/undo", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ undo }),
      }).catch(() => null);
      if (response?.ok) restored();
      else toast(response?.status === 409 ? "시간이 지났거나 내용이 변경되어 되돌릴 수 없습니다." : "변경을 되돌리지 못했습니다.", "error");
    },
  };
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const addToast = useCallback((message: string, type: ToastType = "info", action?: ToastAction) => {
    const id = ++counter.current;
    setToasts(prev => [...prev, { id, message, type, action }]);
    setTimeout(() => dismiss(id), action ? 12000 : type === "error" ? 5000 : 3500);
  }, [dismiss]);

  // Hiding a video intentionally reloads the page to clear private content.
  useEffect(() => {
    try {
      const receipt = sessionStorage.getItem("archive-hide-undo");
      if (!receipt) return;
      sessionStorage.removeItem("archive-hide-undo");
      const { undo, expires } = JSON.parse(receipt);
      if (expires > Date.now()) addToast("영상을 숨겼습니다.", "info", undoAction(addToast, undo, () => {
        try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch {}
        window.location.reload();
      }));
    } catch { /* Session storage may be disabled. */ }
  }, [addToast]);

  return (
    <ToastContext.Provider value={addToast}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            <Icon name={ICONS[t.type]} size={18} className="toast-icon" />
            <p className="toast-message">{t.message}</p>
            {t.action && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                dismiss(t.id);
                t.action?.run();
              }}>{t.action.label}</button>
            )}
            <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="알림 닫기" title="알림 닫기">
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
