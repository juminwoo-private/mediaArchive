"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { frameHue } from "@/lib/frame-hue";

const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const zones = ".person-hero, .playlist-cover, [data-art-tone]";

function tint(image: HTMLImageElement) {
  const zone = image.closest<HTMLElement>(zones);
  if (!zone || zone.dataset.artTone === "chart" || zone.querySelector("img") !== image || !image.naturalWidth) return;
  const hue = frameHue(image);
  if (hue === null) zone.style.removeProperty("--art-tone");
  else zone.style.setProperty("--art-tone", "hsl(" + hue + " 68% 55%)");
}

type Visit = {
  origin: string; destination: string; href: string; index: number;
  top: number; rail: number; rect: DOMRect; src: string; time: number;
};

function matchingLinks(href: string) {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>("#main .media-card a[href]"))
    .filter(link => link.href === href && link.getClientRects().length);
}

function animateCover(visit: Visit, target: HTMLElement) {
  if (!motion() || !visit.src || performance.now() - visit.time > 2500) return;
  const box = target.getBoundingClientRect();
  if (!box.width || box.bottom < 0 || box.top > innerHeight) return;
  const image = new Image();
  image.src = visit.src;
  image.alt = "";
  image.className = "archive-flying-cover";
  Object.assign(image.style, { left: box.left + "px", top: box.top + "px", width: box.width + "px", height: box.height + "px" });
  document.body.append(image);
  const from = visit.rect;
  const transform = "translate(" + (from.left - box.left) + "px," + (from.top - box.top) + "px) scale(" +
    from.width / box.width + "," + from.height / box.height + ")";
  const effect = image.animate([{ transform }, { transform: "none", opacity: 1, offset: .72 }, { opacity: 0 }],
    { duration: 320, easing: "cubic-bezier(.2,.75,.2,1)" });
  effect.finished.then(() => image.remove(), () => image.remove());
}

export default function ArchiveExperience() {
  const pathname = usePathname();
  const visits = useRef(new Map<string, Visit>());
  const returning = useRef(false);
  useEffect(() => {
    const loaded = (e: Event) => { if (e.target instanceof HTMLImageElement) tint(e.target); };
    const remember = (e: MouseEvent) => {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return;
      returning.current = false;
      const clicked = e.target.closest<HTMLAnchorElement>("a[href]");
      const dialog = clicked?.closest('[role="dialog"]');
      const owner = dialog?.id ? document.querySelector('[aria-controls="' + CSS.escape(dialog.id) + '"]') : null;
      const link = owner ? Array.from(owner.closest(".media-card")?.querySelectorAll("a") ?? []).find(a => a.href === clicked?.href)
        : e.target.closest<HTMLAnchorElement>("#main .media-card a[href]");
      const card = link?.closest<HTMLElement>(".media-card");
      if (!link || !card || card.classList.contains("is-selectable") || !/^\/(play|persons)\//.test(link.pathname)) return;
      const photo = card.querySelector<HTMLImageElement>(link.pathname.startsWith("/persons/") ? ".media-card-person img" : ".media-card-img");
      const origin = location.href;
      visits.current.delete(origin);
      visits.current.set(origin, { origin, destination: link.pathname, href: link.href, index: matchingLinks(link.href).indexOf(link),
        top: card.getBoundingClientRect().top, rail: card.closest(".media-row-list")?.scrollLeft ?? 0,
        rect: (photo ?? card).getBoundingClientRect(), src: photo?.currentSrc ?? "", time: performance.now() });
      if (visits.current.size > 20) visits.current.delete(visits.current.keys().next().value!);
    };
    const back = () => { returning.current = true; };
    document.addEventListener("load", loaded, true);
    document.addEventListener("click", remember, true);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("load", loaded, true);
      document.removeEventListener("click", remember, true);
      window.removeEventListener("popstate", back);
    };
  }, []);

  useEffect(() => {
    document.querySelectorAll(zones).forEach(zone => {
      const image = zone.querySelector("img");
      if (image?.complete) tint(image);
    });
    const restore = returning.current && visits.current.get(location.href);
    returning.current = false;
    const last = Array.from(visits.current.values()).at(-1);
    if (!restore && last?.destination !== pathname) return;
    let timer = 0, attempts = 0;
    const check = () => {
      if (restore) {
        const link = matchingLinks(restore.href)[restore.index];
        const card = link?.closest<HTMLElement>(".media-card");
        if (card) {
          card.closest(".media-row-list")?.scrollTo({ left: restore.rail, behavior: "instant" });
          window.scrollBy({ top: card.getBoundingClientRect().top - restore.top, behavior: "instant" });
          if (motion()) card.animate([{ outline: "3px solid var(--primary)", outlineOffset: "3px" },
            { outline: "3px solid transparent", outlineOffset: "6px" }], 1100);
          return;
        }
      } else if (last) {
        const target = document.querySelector<HTMLElement>(pathname.startsWith("/play/") ? ".persistent-player:not(.is-mini) .video-frame, #main .persistent-player-slot" : ".person-hero-avatar");
        if (target?.offsetWidth && target.offsetHeight) { animateCover(last, target); return; }
      }
      if (++attempts < 24) timer = window.setTimeout(check, 80);
    };
    const stop = () => { clearTimeout(timer); cancelAnimationFrame(frame); };
    const frame = requestAnimationFrame(check);
    window.addEventListener("wheel", stop, { once: true });
    window.addEventListener("touchstart", stop, { once: true });
    return () => {
      stop();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
    };
  }, [pathname]);
  return null;
}
