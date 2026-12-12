"use client";

import { useSyncExternalStore } from "react";

const eventName = "archive-shortcuts-change";
const subscribe = (changed: () => void) => {
  window.addEventListener("storage", changed);
  window.addEventListener(eventName, changed);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener(eventName, changed);
  };
};
const empty = () => "";

export function useMobileShortcuts(userId?: string) {
  const key = "archive-mobile-tabs:" + (userId || "guest");
  const saved = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) || ""; } catch { return ""; }
  }, empty);
  const tabs = saved ? saved.split("|") : ["/shorts", "/playlists"];
  const update = (value: string[]) => {
    try {
      localStorage.setItem(key, value.join("|"));
      window.dispatchEvent(new Event(eventName));
      return true;
    } catch { return false; }
  };
  return { tabs, update };
}

export default function MobileShortcuts({ links, tabs, update, onError }: {
  links: { href: string; label: string }[]; tabs: string[]; update: (tabs: string[]) => boolean; onError: () => void;
}) {
  return <details className="mobile-shortcuts">
    <summary>하단 메뉴 편집</summary>
    {tabs.map((tab,i) => <label key={i}>{i + 3}번째 메뉴
      <select className="input-field" value={tab} onChange={e => {
        const selected = e.currentTarget.value;
        if (!update(tabs.map((old, pos) => pos === i ? selected : old === selected ? tab : old))) onError();
      }}>
        {links.map(link => <option key={link.href} value={link.href}>{link.label}</option>)}
      </select>
    </label>)}
    <button className="btn btn-ghost btn-sm" onClick={() => { if (!update(["/shorts", "/playlists"])) onError(); }}>기본 메뉴 복원</button>
  </details>;
}
