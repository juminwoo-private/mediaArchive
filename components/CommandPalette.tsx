"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Icon, { type IconName } from "@/components/Icon";

interface Command {
  label: string;
  href: string;
  icon: IconName;
  account?: boolean;
}

const PAGES: Command[] = [
  { label: "보관함", href: "/library", icon: "photoCards" },
  { label: "쇼츠", href: "/shorts", icon: "verticalVideo" },
  { label: "무대 룩북", href: "/lookbook", icon: "image" },
  { label: "15초 무대 VS", href: "/versus", icon: "zap" },
  { label: "재생목록", href: "/playlists", icon: "listVideo", account: true },
  { label: "AI 큐레이터", href: "/assistant", icon: "sparkles" },
  { label: "영상 탐색", href: "/discover", icon: "search" },
  { label: "나의 리포트", href: "/stats", icon: "barChart", account: true },
  { label: "영상 추가", href: "/add", icon: "plus", account: true },
  { label: "설정", href: "/settings", icon: "settings" },
];
const OPEN_MODAL = 'dialog[open]:modal, [role="dialog"][aria-modal="true"]';

export default function CommandPalette({ loggedIn }: { loggedIn: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const text = query.trim();
  const lowerText = text.toLowerCase();
  const matchedPages = PAGES.filter(page => (!page.account || loggedIn) && page.label.toLowerCase().includes(lowerText));
  const results: Command[] = text ? [
    ...matchedPages,
    { label: `“${text}” 전체에서 검색`, href: `/?${new URLSearchParams({ q: text })}`, icon: "search" },
    { label: `보관함에서 “${text}” 검색`, href: `/library?${new URLSearchParams({ q: text })}`, icon: "photoCards" },
    { label: `인물 “${text}” 영상 보기`, href: `/library?${new URLSearchParams({ person: text })}`, icon: "user" },
    ...(text !== "#" ? [{ label: `태그 “${text}” 영상 보기`, href: `/library?${new URLSearchParams({ tag: text.replace(/^#\s*/, "") })}`, icon: "tag" as const }] : []),
  ] : matchedPages;

  const open = useCallback(() => {
    if (document.querySelector(OPEN_MODAL)) return;
    const focused = document.activeElement;
    previousFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : trigger.current;
    setQuery("");
    setSelected(0);
    setVisible(true);
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || event.repeat || event.altKey) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"));
      const commandKey = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (!commandKey && target instanceof HTMLInputElement && target.closest(".library-search")) return;
      if (!commandKey && (event.key !== "/" || event.ctrlKey || event.metaKey || typing)) return;
      if (document.querySelector(OPEN_MODAL)) return;
      event.preventDefault();
      open();
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [open]);

  useEffect(() => {
    const panel = dialog.current;
    if (!visible || !panel || panel.open) return;
    panel.showModal();
    input.current?.focus();
  }, [visible]);

  function close() {
    setVisible(false);
    previousFocus.current?.focus({ preventScroll: true });
  }

  function navigate(command: Command) {
    dialog.current?.close();
    router.push(command.href);
  }

  return (
    <>
      <button type="button" className="command-trigger" ref={trigger} onClick={open} aria-label="빠른 검색" aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K /" title="빠른 검색 (Ctrl/⌘ + K)">
        <Icon name="search" size={18} /><kbd>Ctrl K</kbd>
      </button>
      {visible && createPortal(
        <dialog ref={dialog} className="command-dialog" aria-label="빠른 검색" onClose={close}
          onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.target !== input.current) return;
            const direction = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (direction) {
              event.preventDefault();
              if (!results.length) return;
              const next = (selected + direction + results.length) % results.length;
              setSelected(next);
              document.getElementById(`command-result-${next}`)?.scrollIntoView({ block: "nearest" });
            } else if (event.key === "Enter" && results[selected]) {
              event.preventDefault();
              navigate(results[selected]);
            }
          }}>
          <div className="command-panel">
            <div className="command-field">
              <Icon name="search" size={20} />
              <input ref={input} role="combobox" aria-label="찾을 영상, 인물, 태그 또는 메뉴" aria-expanded="true" aria-controls="command-results"
                aria-activedescendant={`command-result-${selected}`} placeholder="영상, 인물, 태그 또는 메뉴 검색"
                value={query} onChange={event => { setQuery(event.target.value); setSelected(0); }} />
              <button className="icon-btn" type="button" onClick={() => dialog.current?.close()} aria-label="빠른 검색 닫기"><Icon name="x" size={18} /></button>
            </div>
            <ul className="command-results" id="command-results" role="listbox" aria-label="검색 및 이동">
              {results.map((command, index) => (
                <li key={command.href} id={`command-result-${index}`} role="option" aria-selected={index === selected}
                  onClick={() => navigate(command)}>
                  <Icon name={command.icon} size={17} /><span>{command.label}</span><Icon name="chevronRight" size={15} />
                </li>
              ))}
            </ul>
          </div>
        </dialog>, document.body)}
    </>
  );
}
