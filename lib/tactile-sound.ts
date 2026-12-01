"use client";

import { useSyncExternalStore } from "react";

export const TACTILE_SOUND_KEY = "media-tactile-sound";
const SOUND_EVENT = "media-tactile-sound-change";

let audioCtx: AudioContext | null = null;

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === TACTILE_SOUND_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SOUND_EVENT, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SOUND_EVENT, listener);
  };
}

export function isTactileSoundEnabled(): boolean {
  try {
    return localStorage.getItem(TACTILE_SOUND_KEY) === "1";
  } catch {
    return false;
  }
}

export function useTactileSound() {
  const enabled = useSyncExternalStore(subscribe, isTactileSoundEnabled, () => false);
  const toggle = () => {
    const next = !isTactileSoundEnabled();
    try {
      localStorage.setItem(TACTILE_SOUND_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(SOUND_EVENT));
    } catch {}
    if (next) {
      playTactileSound("chime", true);
    } else if (audioCtx && audioCtx.state === "running") {
      void audioCtx.suspend().catch(() => {});
    }
  };
  return { enabled, toggle };
}

export type TactileSoundKind = "pop" | "shutter" | "chime" | "flip";

function scheduleTone(ctx: AudioContext, kind: TactileSoundKind) {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };

  if (kind === "pop") {
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.055);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.start(now);
    osc.stop(now + 0.085);
  } else if (kind === "shutter") {
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1150, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.05);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.start(now);
    osc.stop(now + 0.075);
  } else if (kind === "flip") {
    osc.type = "sine";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.045);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.start(now);
    osc.stop(now + 0.07);
  } else {
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.06);
    osc.frequency.setValueAtTime(1174, now + 0.12);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.start(now);
    osc.stop(now + 0.25);
  }
}

/** 외부 음원 파일 없이 Web Audio API로 미세한 촉각 효과음을 합성한다 (기본 OFF). */
export function playTactileSound(kind: TactileSoundKind, force = false) {
  if (typeof window === "undefined") return;
  if (!force && !isTactileSoundEnabled()) return;
  try {
    const Ctx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    const ctx = audioCtx;
    if (ctx.state === "suspended") {
      void ctx.resume().then(() => {
        if (force || isTactileSoundEnabled()) scheduleTone(ctx, kind);
      }).catch(() => {});
      return;
    }
    scheduleTone(ctx, kind);
  } catch {
    // 브라우저 정책상 재생이 차단돼도 기능 동작에는 영향을 주지 않는다.
  }
}
