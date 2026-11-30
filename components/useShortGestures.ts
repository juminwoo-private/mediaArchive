import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type SyntheticEvent, type TouchEvent } from "react";

const TAP_GAP = 240;
const PRESS_DELAY = 350;
const MAX_DRIFT = 12;

export function useShortGestures(
  active: boolean, changeRate: (rate: number) => boolean, togglePlay: () => void, addFavorite: () => boolean,
) {
  const [fast, setFast] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [heart, setHeart] = useState<{ x: number; y: number; stamp: number } | null>(null);
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tap = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heartTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const suppress = useRef(false);

  useEffect(() => {
    const reset = () => {
      clearTimeout(press.current);
      clearTimeout(tap.current);
      tap.current = undefined;
      origin.current = null;
      pinch.current = null;
      suppress.current = false;
      changeRate(1);
    };
    return reset;
  }, [active, changeRate]);
  useEffect(() => () => clearTimeout(heartTimer.current), []);

  function release() {
    clearTimeout(press.current);
    origin.current = null;
    changeRate(1);
    setFast(false);
  }

  function onPointerDown(event: PointerEvent<HTMLVideoElement>) {
    if (!active || !event.isPrimary || event.button !== 0) return;
    suppress.current = false;
    origin.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    if (event.clientX < box.left + box.width * 0.75) return;
    press.current = setTimeout(() => {
      if (!changeRate(2)) return;
      clearTimeout(tap.current);
      tap.current = undefined;
      suppress.current = true;
    }, PRESS_DELAY);
  }

  function onPointerMove(event: PointerEvent<HTMLVideoElement>) {
    const start = origin.current;
    if (start?.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) <= MAX_DRIFT) return;
    suppress.current = true;
    release();
  }

  function onPointerEnd(event: PointerEvent<HTMLVideoElement>) {
    if (event.pointerType === "touch" && event.type === "pointerleave") return;
    if (event.type === "pointercancel") {
      suppress.current = true;
      clearTimeout(tap.current);
      tap.current = undefined;
    }
    if (origin.current?.id === event.pointerId) release();
  }

  function onClick(event: MouseEvent<HTMLVideoElement>) {
    if (!active || suppress.current) return;
    if (tap.current) {
      clearTimeout(tap.current);
      tap.current = undefined;
      if (!addFavorite()) return;
      const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
      setHeart({ x: event.clientX - bounds.left, y: event.clientY - bounds.top, stamp: performance.now() });
      clearTimeout(heartTimer.current);
      heartTimer.current = setTimeout(() => setHeart(null), 560);
    } else {
      tap.current = setTimeout(() => {
        tap.current = undefined;
        togglePlay();
      }, TAP_GAP);
    }
  }

  function handlePinch(event: TouchEvent<HTMLVideoElement>) {
    if (!active || event.touches.length !== 2) {
      pinch.current = null;
      return;
    }
    suppress.current = true;
    clearTimeout(tap.current);
    tap.current = undefined;
    release();
    const [first, second] = Array.from(event.touches);
    const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    if (!pinch.current) {
      if (distance > 0) pinch.current = { distance, zoom };
      return;
    }
    setZoom(Math.max(1, Math.min(2, pinch.current.zoom * distance / pinch.current.distance)));
  }

  return {
    speedUp: active && fast,
    heart: active ? heart : null,
    zoom,
    cycleZoom: () => setZoom(value => value < 1.5 ? 1.5 : value < 2 ? 2 : 1),
    handlers: {
      onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerLeave: onPointerEnd, onPointerCancel: onPointerEnd,
      onClick, onTouchStart: handlePinch, onTouchMove: handlePinch, onTouchEnd: handlePinch, onTouchCancel: handlePinch,
      onRateChange: (event: SyntheticEvent<HTMLVideoElement>) => setFast(event.currentTarget.playbackRate === 2),
    },
  };
}
