/** Let one frame paint before starting background work. The timeout covers hidden tabs. */
export function afterFirstPaint(run: () => void, delay: number) {
  let pending = true;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const browser = typeof window !== "undefined" && typeof window.requestAnimationFrame === "function";

  function cancel() {
    pending = false;
    clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
  }

  function flush() {
    if (!pending) return;
    cancel();
    run();
  }

  timer = setTimeout(flush, browser ? delay + 200 : delay);
  if (browser) {
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        clearTimeout(timer);
        timer = setTimeout(flush, delay);
      });
    });
  }
  return { cancel, flush };
}
