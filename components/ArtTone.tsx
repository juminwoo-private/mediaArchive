"use client";

import type { ReactNode } from "react";
import { frameHue } from "@/lib/frame-hue";

// The layout can hydrate before a streamed page. Only tint a mounted cover.
export function artToneRef(zone: HTMLElement | null) {
  if (!zone) return;
  const tint = (image: HTMLImageElement) => {
    const hue = image.naturalWidth ? frameHue(image) : null;
    if (hue === null) zone.style.removeProperty("--art-tone");
    else zone.style.setProperty("--art-tone", `hsl(${hue} 68% 55%)`);
  };
  const onLoad = (event: Event) => {
    if (event.target instanceof HTMLImageElement && event.target === zone.querySelector("img")) {
      tint(event.target);
    }
  };
  zone.addEventListener("load", onLoad, true);
  const image = zone.querySelector("img");
  if (image?.complete) tint(image);
  return () => {
    zone.removeEventListener("load", onLoad, true);
    zone.style.removeProperty("--art-tone");
  };
}

export function PersonHero({ children }: { children: ReactNode }) {
  return <header ref={artToneRef} className="person-hero">{children}</header>;
}
