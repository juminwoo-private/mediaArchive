"use client";

import { useSyncExternalStore } from "react";
import { applyTheme, sanitize, DEFAULT_THEME, THEME_STORAGE_KEY, type ThemePreferences } from "./ui-theme";

let current: ThemePreferences | undefined;
const listeners = new Set<() => void>();

function readTheme() {
  if (!current) {
    try { current = sanitize(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? "null")); }
    catch { current = DEFAULT_THEME; }
  }
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    current = undefined;
    applyTheme(readTheme());
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useUiTheme() {
  const theme = useSyncExternalStore(subscribe, readTheme, () => DEFAULT_THEME);
  const update = (change: Partial<ThemePreferences>) => {
    const previous = readTheme();
    current = sanitize({
      ...previous, ...change,
      autoAccent: change.autoAccent ?? (change.accentHex ? false : previous.autoAccent),
    });
    try { localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(current)); } catch {}
    applyTheme(current);
    listeners.forEach(listener => listener());
  };
  return { theme, update };
}
