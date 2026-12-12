import { useState } from "react";

// Keep the original while the replacement loads. Missing images use native lazy loading.
export function useQualityCover(id: string, original: string | null, external: boolean) {
  const [broken, setBroken] = useState<string>();
  const [upgrade, setUpgrade] = useState<string>();
  const [unavailable, setUnavailable] = useState<string>();
  const generated = external ? null : "/api/quality-cover?id=" + encodeURIComponent(id);
  const fallback = original && broken !== original ? original : null;
  const thumb = generated && unavailable !== generated && (!fallback || upgrade === original) ? generated : fallback;
  function failCover() {
    if (thumb === generated && generated) setUnavailable(generated);
    else if (original) setBroken(original);
  }
  function inspectCover(image: HTMLImageElement) {
    if (original && generated && thumb === original && unavailable !== generated &&
        Math.max(image.naturalWidth, image.naturalHeight) < 600) {
      const next = new Image();
      next.onload = () => {
        if (next.naturalWidth * next.naturalHeight > image.naturalWidth * image.naturalHeight) setUpgrade(original);
      };
      next.onerror = () => setUnavailable(generated);
      next.src = generated;
    }
  }
  return { thumb, inspectCover, failCover };
}
