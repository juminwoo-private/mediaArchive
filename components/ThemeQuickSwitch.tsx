"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import { THEMES } from "@/lib/ui-theme";
import { useUiTheme } from "@/lib/use-ui-theme";
import styles from "./ThemeQuickSwitch.module.css";

const ThemeQuickSwitchPopover = dynamic(() => import("./ThemeQuickSwitchPopover"), { ssr: false });

export default function ThemeQuickSwitch() {
  const { theme, update } = useUiTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const handleClose = useCallback(() => setOpen(false), []);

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

      {open && (
        <ThemeQuickSwitchPopover
          rootRef={rootRef}
          theme={theme}
          update={update}
          onClose={handleClose}
        />
      )}
    </div>
  );
}
