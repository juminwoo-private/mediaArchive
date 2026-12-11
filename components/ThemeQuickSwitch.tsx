"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Icon from "@/components/Icon";
import { ACCENTS, THEMES } from "@/lib/ui-theme";
import { useUiTheme } from "@/lib/use-ui-theme";
import { useTactileSound } from "@/lib/tactile-sound";
import styles from "./ThemeQuickSwitch.module.css";

const SHORT_LABEL: Record<(typeof THEMES)[number]["value"], string> = {
  cream: "크림",
  cinema: "시네마",
  y2k: "Y2K",
};

/** 헤더에서 테마(크림·시네마·Y2K)와 최애 컬러를 1클릭으로 바꾸는 팝오버 스위치 */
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
      const popW = pop.offsetWidth || Math.min(280, window.innerWidth * 0.86);
      const popH = pop.offsetHeight || 260;
      const preferredLeft = rect.right - popW;
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, preferredLeft));
      const bottomMargin = window.innerWidth <= 640 ? 68 : 12;
      const spaceBelow = window.innerHeight - bottomMargin - rect.bottom - 8;
      const top = spaceBelow >= Math.min(popH, 180)
        ? rect.bottom + 8
        : Math.max(12, rect.top - popH - 8);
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
        <span className={styles.label}>{SHORT_LABEL[theme.themeMode]}</span>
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
                    aria-checked={selected}
                    className={styles.themeBtn}
                    onClick={() => update({ themeMode: option.value })}
                  >
                    <span className={styles.sample} style={{ background: option.preview }} aria-hidden="true" />
                    <span>{SHORT_LABEL[option.value]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.group}>
            <span className={styles.groupTitle}>최애 컬러</span>
            <div className={styles.swatches}>
              {ACCENTS.map(([label, hex]) => (
                <button
                  key={hex}
                  type="button"
                  className={styles.swatch}
                  aria-label={label}
                  title={label}
                  aria-pressed={theme.accentHex === hex}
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
