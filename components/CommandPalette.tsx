"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import Icon, { type IconName } from "@/components/Icon";
import { COMMAND_QUERY_LIMIT, type CommandResult, type CommandResultKind } from "@/lib/command-search-shared";

interface Command {
  label: string;
  href: string;
  icon: IconName;
  access?: "user" | "admin";
  detail?: string;
  image?: string | null;
  kind?: CommandResultKind;
  recent?: boolean;
}

const PAGES: Command[] = [
  { label: "홈", href: "/", icon: "home" },
  { label: "보관함", href: "/library", icon: "photoCards" },
  { label: "쇼츠", href: "/shorts", icon: "verticalVideo" },
  { label: "무대 룩북", href: "/lookbook", icon: "image" },
  { label: "15초 무대 VS", href: "/versus", icon: "zap" },
  { label: "재생목록", href: "/playlists", icon: "listVideo", access: "user" },
  { label: "AI 큐레이터", href: "/assistant", icon: "sparkles" },
  { label: "영상 탐색", href: "/discover", icon: "search" },
  { label: "보관함 탐색", href: "/discover/archive", icon: "photoCards" },
  { label: "무대 영상 도감", href: "/discover/stages", icon: "calendar", access: "user" },
  { label: "보관함 연대기", href: "/discover/timeline", icon: "calendar", access: "user" },
  { label: "인기곡 연대기", href: "/discover/charts", icon: "disc", access: "user" },
  { label: "나의 시청 기록", href: "/history", icon: "clock", access: "user" },
  { label: "나중에 볼 영상", href: "/history?tab=later", icon: "bookmark", access: "user" },
  { label: "나의 명장면 · 장면 북마크", href: "/history?tab=scenes", icon: "film", access: "user" },
  { label: "나의 리포트", href: "/stats", icon: "barChart", access: "user" },
  { label: "다운로드", href: "/downloads", icon: "download", access: "user" },
  { label: "분류 관리", href: "/manage", icon: "tag", access: "admin" },
  { label: "영상 추가", href: "/add", icon: "plus", access: "user" },
  { label: "설정", href: "/settings", icon: "settings" },
];
const OPEN_MODAL = 'dialog[open]:modal, [role="dialog"][aria-modal="true"]';

const RESULT_TYPES: Record<CommandResultKind, { icon: IconName; label: string }> = {
  person: { icon: "user", label: "인물" },
  media: { icon: "film", label: "미디어" },
  playlist: { icon: "listVideo", label: "재생목록" },
  tag: { icon: "tag", label: "태그" },
};

export default function CommandPalette({ loggedIn, admin, secretMode }: { loggedIn: boolean; admin: boolean; secretMode: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const onSharedVideo = pathname?.startsWith("/v/") ?? false;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [composing, setComposing] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [search, setSearch] = useState<{ query: string; results: CommandResult[]; failed: boolean } | null>(null);
  const text = query.trim();
  const lowerText = text.toLowerCase();
  const currentSearch = !composing && search?.query === text ? search : null;
  const live: Command[] = currentSearch?.results.map(result => ({ ...result, icon: RESULT_TYPES[result.kind].icon })) ?? [];
  const matchedPages = PAGES.filter(page => (!page.access || (loggedIn && (page.access !== "admin" || admin))) && page.label.toLowerCase().includes(lowerText));
  const matchCount = live.length + matchedPages.length;
  const results: Command[] = text ? [
    ...live,
    ...matchedPages,
    { label: `“${text}” 전체에서 검색`, href: `/?${new URLSearchParams({ q: text })}`, icon: "search" },
    { label: `보관함에서 “${text}” 검색`, href: `/library?${new URLSearchParams({ q: text })}`, icon: "photoCards" },
    ...(!text.startsWith("#") ? [{ label: `인물 “${text}” 영상 보기`, href: `/library?${new URLSearchParams({ person: text })}`, icon: "user" as const }] : []),
    ...(text !== "#" ? [{ label: `태그 “${text}” 영상 보기`, href: `/library?${new URLSearchParams({ tag: text.replace(/^#\s*/, "") })}`, icon: "tag" as const }] : []),
  ] : [...recent.map(label => ({ label, href: "", recent: true, icon: "clock" as const })), ...matchedPages];
  const active = Math.min(selected, results.length - 1);
  const searchable = Boolean(visible && text && text !== "#" && !composing);

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ q: text });
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/command-search?${params}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Search failed");
        const { results } = await response.json() as { results: CommandResult[] };
        if (!controller.signal.aborted) {
          setSelected(0);
          setSearch({ query: text, results, failed: false });
        }
      } catch {
        if (!controller.signal.aborted) setSearch({ query: text, results: [], failed: true });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchable, text]);


  const open = useCallback(() => {
    if (onSharedVideo || document.querySelector(OPEN_MODAL)) return;
    const focused = document.activeElement;
    previousFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : trigger.current;
    setQuery("");
    setSearch(null);
    setComposing(false);
    setSelected(0);
    setVisible(true);
  }, [onSharedVideo]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (onSharedVideo || event.isComposing || event.defaultPrevented || event.repeat || event.altKey) return;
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
  }, [onSharedVideo, open]);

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
    if (command.recent) {
      setQuery(command.label);
      setSelected(0);
      input.current?.focus();
      return;
    }
    if (text && text !== "#" && !secretMode) {
      setRecent(previous => [text, ...previous.filter(value => value.toLowerCase() !== lowerText)].slice(0, 5));
    }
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
            if (composing || event.nativeEvent.isComposing || event.keyCode === 229 || event.target !== input.current) return;
            const direction = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (direction) {
              event.preventDefault();
              if (!results.length) return;
              const next = (active + direction + results.length) % results.length;
              setSelected(next);
              document.getElementById(`command-result-${next}`)?.scrollIntoView({ block: "nearest" });
            } else if (event.key === "Enter" && results[active]) {
              event.preventDefault();
              navigate(results[active]);
            }
          }}>
          <div className="command-panel">
            <div className="command-field">
              <Icon name="search" size={20} />
              <input ref={input} role="combobox" aria-label="찾을 영상, 인물, 재생목록, 태그 또는 메뉴" aria-expanded="true" aria-autocomplete="list" aria-controls="command-results"
                aria-activedescendant={active >= 0 ? `command-result-${active}` : undefined} placeholder="영상, 인물, 재생목록, 태그 검색"
                value={query} maxLength={COMMAND_QUERY_LIMIT} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onChange={event => { setQuery(event.target.value); setSelected(0); }} />
              <button className="icon-btn" type="button" onClick={() => dialog.current?.close()} aria-label="빠른 검색 닫기"><Icon name="x" size={18} /></button>
            </div>
            <p className="command-status" role="status">
              {searchable && (!currentSearch ? "검색 중…" : currentSearch.failed ? "빠른 검색을 불러오지 못했습니다." : !matchCount ? "일치하는 항목이 없습니다." : `${matchCount}개 항목`)}
            </p>
            <ul className="command-results" id="command-results" role="listbox" aria-label="검색 및 이동">
              {results.map((command, index) => (
                <li key={command.recent ? command.label : `${command.kind ?? "command"}-${command.href}`} id={`command-result-${index}`}
                  role="option" aria-selected={index === active} onMouseMove={() => setSelected(index)} onClick={() => navigate(command)}>
                  <span className="command-preview" aria-hidden="true" data-kind={command.kind}>
                    <Icon name={command.icon} size={17} />
                    {command.image && <Image src={command.image} alt="" fill unoptimized referrerPolicy="no-referrer"
                      onError={event => { event.currentTarget.hidden = true; }} />}
                  </span>
                  <span className="command-label">
                    <span>{command.label}</span>
                    {(command.detail || command.recent) && <small>{command.recent ? "최근 검색" : command.detail}</small>}
                  </span>
                  {command.kind && <small className="command-kind">{RESULT_TYPES[command.kind].label}</small>}
                  <Icon name="chevronRight" size={15} />
                </li>
              ))}
            </ul>
          </div>
        </dialog>, document.body)}
    </>
  );
}
