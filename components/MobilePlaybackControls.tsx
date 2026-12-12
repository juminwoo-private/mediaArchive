"use client";

import { useId, useRef, type PointerEvent, type ReactNode } from "react";
import Icon from "@/components/Icon";

export function usePlayerSwipe({ enabled, previous, next, minimize, controlInset = 58 }: {
  enabled: boolean;
  previous: () => void;
  next: () => void;
  minimize?: () => void;
  controlInset?: number;
}) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (!enabled || event.pointerType !== "touch" || !event.isPrimary) return;
      if ((event.target as Element).closest("button, a, input, select, [role=dialog]")) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientY > rect.bottom - controlInset) return;
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const initial = start.current;
      start.current = null;
      if (!enabled || initial?.id !== event.pointerId) return;
      const x = event.clientX - initial.x;
      const y = event.clientY - initial.y;
      if (Math.abs(x) >= 52 && Math.abs(x) > Math.abs(y) * 1.35) {
        if (x < 0) next();
        else previous();
      } else if (y >= 64 && y > Math.abs(x) * 1.35) {
        minimize?.();
      }
    },
    onPointerCancel() { start.current = null; },
  };
}

export function MobilePlayerSheet({ children, minimize }: { children: ReactNode; minimize?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  return <div className="mobile-playback-controls">
    <button type="button" className="btn btn-secondary btn-sm" onClick={() => ref.current?.showModal()}>
      <Icon name="settings" size={16} />재생 설정
    </button>
    {minimize && <button type="button" className="btn btn-ghost btn-sm" onClick={minimize}>
      <Icon name="minimize" size={16} />작은 창
    </button>}
    <dialog ref={ref} className="mobile-playback-sheet" aria-labelledby={title} onClick={event => {
      if (event.target === event.currentTarget) ref.current?.close();
    }}>
      <div className="mobile-playback-sheet-content">
        <header>
          <h2 id={title}>재생 설정</h2>
          <button type="button" className="icon-btn" aria-label="재생 설정 닫기" onClick={() => ref.current?.close()}><Icon name="x" size={18} /></button>
        </header>
        <div className="mobile-playback-sheet-actions">{children}</div>
      </div>
    </dialog>
  </div>;
}
