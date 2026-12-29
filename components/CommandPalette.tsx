"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Icon from "@/components/Icon";

const OPEN_MODAL = 'dialog[open]:modal, [role="dialog"][aria-modal="true"]';

const CommandPaletteDialog = dynamic(() => import("./CommandPaletteDialog"), { ssr: false });

export default function CommandPalette({ loggedIn, admin, secretMode }: { loggedIn: boolean; admin: boolean; secretMode: boolean }) {
  const pathname = usePathname();
  const onSharedVideo = pathname?.startsWith("/v/") ?? false;
  const trigger = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  const open = useCallback(() => {
    if (onSharedVideo || document.querySelector(OPEN_MODAL)) return;
    const focused = document.activeElement;
    previousFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : trigger.current;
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

  const handleClose = useCallback(() => {
    setVisible(false);
    previousFocus.current?.focus({ preventScroll: true });
  }, []);

  const handleRecordRecent = useCallback((term: string) => {
    const lower = term.toLowerCase();
    setRecent(previous => [term, ...previous.filter(value => value.toLowerCase() !== lower)].slice(0, 5));
  }, []);

  return (
    <>
      <button type="button" className="command-trigger" ref={trigger} onClick={open} aria-label="빠른 검색" aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K /" title="빠른 검색 (Ctrl/⌘ + K 또는 /)">
        <Icon name="search" size={18} /><kbd>Ctrl K</kbd>
      </button>
      {visible && (
        <CommandPaletteDialog
          loggedIn={loggedIn}
          admin={admin}
          secretMode={secretMode}
          recent={recent}
          onRecordRecent={handleRecordRecent}
          onClose={handleClose}
        />
      )}
    </>
  );
}
