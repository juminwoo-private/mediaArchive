"use client";

import { useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import Icon from "@/components/Icon";
import { gestureOptions, getGestureSnapshot, readGesturePreferences, setGesturePreference, subscribeToGesturePreferences } from "@/lib/player-gestures";

export function PlayerGestureSettings() {
  const snapshot = useSyncExternalStore(subscribeToGesturePreferences, getGestureSnapshot, () => null);
  const preferences = readGesturePreferences(snapshot);
  return <section className="card" id="player-gesture-settings" aria-labelledby="player-gesture-title">
    <header className="card-header">
      <div>
        <h2 className="card-title" id="player-gesture-title"><Icon name="settings" size={18} />모바일 재생 제스처</h2>
        <p className="card-desc">이 브라우저에 저장됩니다. YouTube는 영상 아래 손잡이에서 제스처를 사용할 수 있습니다.</p>
      </div>
    </header>
    <div className="card-body player-gesture-options">
      {gestureOptions.map(([key, label]) => <label key={key}>
        <input type="checkbox" checked={preferences[key]} onChange={event => setGesturePreference(key, event.target.checked)} />
        {label}
      </label>)}
    </div>
  </section>;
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
          <button type="button" className="icon-btn" aria-label="재생 설정 닫기" title="재생 설정 닫기" onClick={() => ref.current?.close()}><Icon name="x" size={18} /></button>
        </header>
        <div className="mobile-playback-sheet-actions">{children}</div>
      </div>
    </dialog>
  </div>;
}
