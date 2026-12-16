"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

type Visit = {
  destination: string; href: string; index: number;
  top: number; scrollY: number; rail: number; rect?: DOMRect; src: string; time: number;
};

const cardSelector = ".media-card, .media-table tbody tr";

function locationKey(url: Pick<URL, "pathname" | "search" | "hash">) {
  const query = new URLSearchParams(url.search);
  query.sort();
  const search = query.toString();
  return url.pathname + (search ? "?" + search : "") + url.hash;
}

function matchingLinks(href: string) {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>("#main .media-card a[href], #main .media-table tbody a[href]"))
    .filter(link => link.href === href && link.getClientRects().length);
}

function animateCover(visit: Visit, target: HTMLElement) {
  if (!motion() || !visit.src || !visit.rect || performance.now() - visit.time > 2500) return;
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
  const returning = useRef<string | null>(null);
  const playbackOrigin = useRef<string | null>(null);
  useEffect(() => {
    const remember = (e: MouseEvent) => {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return;
      const clicked = e.target.closest<HTMLAnchorElement>("a[href]");
      returning.current = null;
      if (!clicked || clicked.origin !== location.origin || clicked.target && clicked.target !== "_self") return;
      if (clicked.hasAttribute("data-play-list-return")) {
        const destination = locationKey(clicked);
        if (destination === playbackOrigin.current) returning.current = destination;
        return;
      }
      const dialog = clicked?.closest('[role="dialog"]');
      const owner = dialog?.id ? document.querySelector('[aria-controls="' + CSS.escape(dialog.id) + '"]') : null;
      const link = owner ? Array.from(owner.closest(".media-card")?.querySelectorAll("a") ?? []).find(a => a.href === clicked?.href)
        : clicked;
      const card = link?.closest<HTMLElement>(cardSelector);
      const opensPlay = clicked.pathname.startsWith("/play/");
      const fromLibrary = location.pathname === "/" || location.pathname === "/library";
      if (!location.pathname.startsWith("/play/")) playbackOrigin.current = null;
      if (card?.classList.contains("is-selectable") || !clicked.closest("#main") && !owner) return;
      if (!opensPlay && !(clicked.pathname.startsWith("/persons/") && card)) return;
      if (!card && !(opensPlay && fromLibrary)) return;
      const photo = card?.querySelector<HTMLImageElement>(clicked.pathname.startsWith("/persons/") ? ".media-card-person img" : ".media-card-img");
      const origin = locationKey(location);
      if (opensPlay && fromLibrary) playbackOrigin.current = origin;
      visits.current.delete(origin);
      visits.current.set(origin, {
        destination: clicked.pathname, href: clicked.href, index: link ? matchingLinks(clicked.href).indexOf(link) : -1,
        top: card?.getBoundingClientRect().top ?? 0, scrollY: window.scrollY,
        rail: card?.closest(".media-row-list")?.scrollLeft ?? 0,
        rect: (photo ?? card)?.getBoundingClientRect(), src: photo?.currentSrc ?? "", time: performance.now(),
      });
      if (visits.current.size > 20) visits.current.delete(visits.current.keys().next().value!);
    };
    const back = () => { returning.current = locationKey(location); };
    document.addEventListener("click", remember, true);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("click", remember, true);
      window.removeEventListener("popstate", back);
    };
  }, []);

  useEffect(() => {
    const here = locationKey(location);
    const restore = returning.current === here ? visits.current.get(here) : undefined;
    returning.current = null;
    const last = Array.from(visits.current.values()).at(-1);
    if (!restore && last?.destination !== pathname) return;
    let timer = 0, attempts = 0;
    const check = () => {
      if (restore) {
        const link = matchingLinks(restore.href)[restore.index];
        const card = link?.closest<HTMLElement>(cardSelector);
        if (card) {
          card.closest(".media-row-list")?.scrollTo({ left: restore.rail, behavior: "instant" });
          window.scrollBy({ top: card.getBoundingClientRect().top - restore.top, behavior: "instant" });
          if (motion()) card.animate([{ outline: "3px solid var(--primary)", outlineOffset: "3px" },
            { outline: "3px solid transparent", outlineOffset: "6px" }], 1100);
          return;
        }
        const library = document.querySelector("#main .library-page");
        if ((restore.index < 0 || attempts >= 23) && library) {
          const availableHeight = document.documentElement.scrollHeight - window.innerHeight;
          if (availableHeight >= restore.scrollY || attempts >= 39) {
            window.scrollTo({ top: restore.scrollY, behavior: "instant" });
            return;
          }
        }
      } else if (last) {
        const target = document.querySelector<HTMLElement>(pathname.startsWith("/play/") ? ".persistent-player:not(.is-mini) .video-frame, #main .persistent-player-slot" : ".person-hero-avatar");
        if (target?.offsetWidth && target.offsetHeight) { animateCover(last, target); return; }
      }
      if (++attempts < (restore ? 40 : 24)) timer = window.setTimeout(check, 80);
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
