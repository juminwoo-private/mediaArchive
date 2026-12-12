"use client";

import { createContext, useContext, useState, useCallback, useRef } from "react";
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
            <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="알림 닫기">
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
