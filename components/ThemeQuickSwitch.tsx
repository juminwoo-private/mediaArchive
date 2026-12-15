"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Icon from "@/components/Icon";
import { ACCENTS, THEMES } from "@/lib/ui-theme";
import { useUiTheme } from "@/lib/use-ui-theme";
import { useTactileSound } from "@/lib/tactile-sound";
import styles from "./ThemeQuickSwitch.module.css";

export default function ThemeQuickSwitch() {
  const { theme, update } = useUiTheme();
  const { enabled: soundOn, toggle: toggleSound } = useTactileSound();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const placePopover = () => {
      const root = rootRef.current;
      const pop = popoverRef.current;
      if (!root || !pop) return;
      const rect = root.getBoundingClientRect();
      const popW = pop.offsetWidth || Math.min(320, window.innerWidth - 24);
      const preferredLeft = rect.right - popW;
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, preferredLeft));
      const bottomMargin = window.innerWidth <= 640 ? 68 : 12;
      const spaceBelow = window.innerHeight - bottomMargin - rect.bottom - 8;
      const spaceAbove = rect.top - 20;
      const below = spaceBelow >= Math.min(pop.scrollHeight + 2, spaceAbove);
      pop.style.maxHeight = Math.max(0, below ? spaceBelow : spaceAbove) + "px";
      const top = below ? rect.bottom + 8 : Math.max(12, rect.top - pop.offsetHeight - 8);
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    };
    placePopover();
    window.addEventListener("resize", placePopover);
    window.addEventListener("scroll", placePopover, { passive: true });
    return () => {
      window.removeEventListener("resize", placePopover);
      window.removeEventListener("scroll", placePopover);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.wrap} ref={rootRef}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls="theme-quick-popover"
        aria-label="테마 및 최애 컬러 바꾸기"
        title="테마·최애 컬러 빠른 전환"
      >
        <span className={styles.dot} style={{ background: theme.accentHex }} aria-hidden="true" />
        <span className={styles.label}>{THEMES.find(option => option.value === theme.themeMode)?.short}</span>
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div
          id="theme-quick-popover"
          ref={popoverRef}
          className={styles.popover}
          role="dialog"
          aria-label="화면 무드 선택"
        >
          <div className={styles.group}>
            <span className={styles.groupTitle}>무드 테마</span>
            <div className={styles.themes} role="radiogroup" aria-label="무드 테마">
              {THEMES.map(option => {
                const selected = theme.themeMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    title={option.description}
                    aria-label={option.label}
                    aria-checked={selected}
                    className={styles.themeBtn}
                    onClick={() => update({ themeMode: option.value })}
                  >
                    <span className={styles.sample} style={{ background: option.preview }} aria-hidden="true" />
                    <span>{option.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.group}>
            <div className={styles.colorRow}>
              <span className={styles.groupTitle}>최애 컬러</span>
              <button type="button" className={styles.soundBtn} aria-pressed={theme.autoAccent} onClick={() => update({ autoAccent: true })}>테마 기본색</button>
            </div>
            <div className={styles.swatches}>
              {ACCENTS.map(([label, hex]) => (
                <button
                  key={hex}
                  type="button"
                  className={styles.swatch}
                  aria-label={label}
                  title={label}
                  aria-pressed={!theme.autoAccent && theme.accentHex === hex}
                  onClick={() => update({ accentHex: hex })}
                >
                  <span style={{ background: hex }} />
                </button>
              ))}
            </div>
          </div>

          <div className={styles.soundRow}>
            <span>촉각 효과음</span>
            <button
              type="button"
              role="switch"
              aria-checked={soundOn}
              className={styles.soundBtn}
              onClick={toggleSound}
            >
              {soundOn ? "ON" : "OFF"}
            </button>
          </div>

          <Link href="/settings" className={styles.moreLink} onClick={() => setOpen(false)}>
            <Icon name="sparkles" size={14} />
            상세 꾸미기·브랜드 이름 설정
          </Link>
        </div>,
        document.body,
      )}
    </div>
  );
}
