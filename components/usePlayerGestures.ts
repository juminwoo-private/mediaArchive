"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { readGesturePreferences } from "@/lib/player-gestures";

interface GestureActions {
  seek?: (delta: number) => void;
  hold?: () => (() => void) | undefined;
  previous?: () => void;
  next?: () => void;
  minimize?: () => void;
  restore?: () => void;
}

type GestureOptions = GestureActions & {
  enabled: boolean;
  mediaKey: string;
  controlInset?: number;
};

const TAP_SLOP = 12;
const DOUBLE_TAP_MS = 300;
const HOLD_MS = 350;

export function usePlayerGestures(ref: RefObject<HTMLElement | null>, options: GestureOptions) {
  const { enabled, mediaKey, controlInset = 0 } = options;
  const actions = useRef(options);
  useLayoutEffect(() => { actions.current = options; });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    return attachPlayerGestures(element, () => actions.current, controlInset);
  }, [ref, enabled, mediaKey, controlInset]);
}

export function attachPlayerGestures(element: HTMLElement, getActions: () => GestureActions, controlInset = 0) {
  let start: { id: number; x: number; y: number; side: -1 | 0 | 1; time: number } | null = null;
  let tap: { x: number; y: number; side: -1 | 1; time: number } | null = null;
  let holdTimer: number | undefined;
  let restoreRate: (() => void) | undefined;
  let held = false;
  let moved = false;
  let prefs = readGesturePreferences();

  const stopHolding = () => {
    window.clearTimeout(holdTimer);
    holdTimer = undefined;
    restoreRate?.();
    restoreRate = undefined;
  };
  const cancel = () => {
    start = null;
    tap = null;
    stopHolding();
  };

  const onStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (event.touches.length !== 1) {
      cancel();
      return;
    }
    const rawTarget = event.target as (EventTarget & { closest?: Element["closest"]; parentElement?: Element | null }) | null;
    const targetElement = rawTarget && typeof rawTarget.closest === "function" ? rawTarget : rawTarget?.parentElement ?? null;
    const control = targetElement?.closest?.("button, a, input, select, textarea, [role=dialog], .player-notice");
    if (control && control !== element) {
      cancel();
      return;
    }
    const rect = element.getBoundingClientRect();
    if (touch.clientY >= rect.bottom - Math.min(controlInset, rect.height / 2)) {
      cancel();
      return;
    }
    prefs = readGesturePreferences();
    const x = (touch.clientX - rect.left) / rect.width;
    const side = x < 0.4 ? -1 : x > 0.6 ? 1 : 0;
    start = { id: touch.identifier, x: touch.clientX, y: touch.clientY, side, time: event.timeStamp };
    held = false;
    moved = false;
    if (prefs.hold && getActions().hold) {
      holdTimer = window.setTimeout(() => {
        holdTimer = undefined;
        restoreRate = getActions().hold?.();
        held = Boolean(restoreRate);
        if (held) tap = null;
      }, HOLD_MS);
    }
  };

  const onMove = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!start || touch.identifier !== start.id) return;
    const x = touch.clientX - start.x;
    const dx = Math.abs(x);
    const dy = touch.clientY - start.y;
    if (Math.hypot(dx, dy) > TAP_SLOP) {
      moved = true;
      tap = null;
      stopHolding();
    }
    const { previous, next, minimize, restore } = getActions();
    const atTop = (window.scrollY ?? 0) <= 2;
    // Capture only the enabled drag direction. A page scroll can start in the opposite direction.
    if (event.cancelable && (
      (prefs.trackSwipe && (x < 0 ? next : previous) && dx > 7 && dx > Math.abs(dy) * 1.35)
      || (atTop && prefs.minimize && minimize && dy > 7 && dy > dx * 1.35)
      || (prefs.restore && restore && dy < -7 && -dy > dx * 1.35)
    )) event.preventDefault();
  };

  const onEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!start || touch.identifier !== start.id) return;
    const initial = start;
    start = null;
    stopHolding();
    if (held) {
      event.preventDefault();
      return;
    }
    const x = touch.clientX - initial.x;
    const y = touch.clientY - initial.y;
    const { previous, next, minimize, restore, seek } = getActions();
    const horizontal = Math.abs(x) >= 52 && Math.abs(x) > Math.abs(y) * 1.35;
    const vertical = Math.abs(y) > Math.abs(x) * 1.35;
    const atTop = (window.scrollY ?? 0) <= 2;
    const swipe = horizontal && prefs.trackSwipe ? (x < 0 ? next : previous)
      : vertical && atTop && y >= 64 && prefs.minimize ? minimize
      : vertical && y <= -48 && prefs.restore ? restore : undefined;
    if (swipe && event.cancelable) {
      tap = null;
      event.preventDefault();
      swipe();
      return;
    }
    if (moved || Math.hypot(x, y) > TAP_SLOP || !seek || !prefs.doubleTap || !initial.side
        || event.timeStamp - initial.time >= HOLD_MS || !event.cancelable) {
      tap = null;
      return;
    }
    // Reserve side taps for seeking so native tap/double-tap doesn't also toggle playback.
    event.preventDefault();
    if (tap && tap.side === initial.side && event.timeStamp - tap.time <= DOUBLE_TAP_MS
        && Math.hypot(tap.x - initial.x, tap.y - initial.y) <= 40) {
      tap = null;
      seek(initial.side * 10);
    } else {
      tap = { x: initial.x, y: initial.y, side: initial.side, time: event.timeStamp };
    }
  };
  const onContextMenu = (event: Event) => { if (start && (held || holdTimer !== undefined)) event.preventDefault(); };
  const onVisibilityChange = () => { if (document.hidden) cancel(); };

  element.addEventListener("touchstart", onStart, { passive: true });
  element.addEventListener("touchmove", onMove, { passive: false });
  element.addEventListener("touchend", onEnd, { passive: false });
  element.addEventListener("touchcancel", cancel);
  element.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    cancel();
    element.removeEventListener("touchstart", onStart);
    element.removeEventListener("touchmove", onMove);
    element.removeEventListener("touchend", onEnd);
    element.removeEventListener("touchcancel", cancel);
    element.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("blur", cancel);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
