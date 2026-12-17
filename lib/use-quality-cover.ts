import { useState } from "react";
import { responsiveThumbnailVariant } from "@/lib/thumbnail-width";

// Keep the original while the replacement loads. Missing images use native lazy loading.
export function useQualityCover(id: string, original: string | null, external: boolean) {
  const [broken, setBroken] = useState<string>();
  const [upgrade, setUpgrade] = useState<string>();
  const [unavailable, setUnavailable] = useState<string>();
  // Bypass responses cached by the former one-hour cache policy.
  const generated = external ? null : "/api/quality-cover?id=" + encodeURIComponent(id) + "&v=2";
  const fallback = original && broken !== original ? original : null;
  const thumb = generated && unavailable !== generated && (!fallback || upgrade === original) ? generated : fallback;
  function failCover() {
    if (thumb === generated && generated) setUnavailable(generated);
    else if (original) setBroken(original);
  }
  function inspectCover(image: HTMLImageElement) {
    const variant = responsiveThumbnailVariant(image.currentSrc);
    const density = variant?.density ?? 1;
    const width = image.naturalWidth * density;
    const height = image.naturalHeight * density;
    // A density-adjusted variant at the requested width may come from a much larger source.
    if (variant && (!variant.density || Math.abs(width - variant.width) <= density)) return;
    if (original && generated && thumb === original && unavailable !== generated &&
        Math.max(width, height) < 600) {
      const next = new Image();
      next.onload = () => {
        if (next.naturalWidth * next.naturalHeight > width * height) setUpgrade(original);
      };
      next.onerror = () => setUnavailable(generated);
      next.src = generated;
    }
  }
  return { thumb, inspectCover, failCover };
}
