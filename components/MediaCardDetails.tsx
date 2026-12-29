"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import AddToPlaylist from "@/components/AddToPlaylist";
import { AddToInstantQueue } from "@/components/InstantQueue";
import FavoriteButton from "@/components/FavoriteButton";
import WatchLaterButton from "@/components/WatchLaterButton";
import Icon from "@/components/Icon";
import PersonAvatar from "@/components/PersonAvatar";
import PreviewVideo from "@/components/PreviewVideo";
import StickerTags from "@/components/StickerTags";
import styles from "./MediaCard.module.css";

const HOVER_DELAY_MS = 450;
const LONG_PRESS_MS = 500;
const HOVER_EXIT_MS = 160;
const VIEWPORT_GUTTER = 12;
const PLAYLIST_DIALOG = '[aria-labelledby="playlist-modal-title"]';

type OpenMethod = "hover" | "touch" | "button" | null;
type Timer = ReturnType<typeof setTimeout>;
let dismissCurrent: (() => void) | undefined;

export function useMediaCardDetails(disabled: boolean) {
  const [open, setOpen] = useState<OpenMethod>(null);
  const [previousDisabled, setPreviousDisabled] = useState(disabled);
  if (previousDisabled !== disabled) {
    setPreviousDisabled(disabled);
    setOpen(null);
  }
  const anchor = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const activeMethod = useRef<OpenMethod>(null);
  const hoverTimer = useRef<Timer | undefined>(undefined);
  const exitTimer = useRef<Timer | undefined>(undefined);
  const touchTimer = useRef<Timer | undefined>(undefined);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);
  const hoverBlockedUntil = useRef(0);

  const close = useCallback(() => {
    clearTimeout(hoverTimer.current);
    clearTimeout(exitTimer.current);
    clearTimeout(touchTimer.current);
    activeMethod.current = null;
    hoverBlockedUntil.current = Date.now() + HOVER_DELAY_MS;
    setOpen(null);
  }, []);
  const show = (method: NonNullable<OpenMethod>) => {
    if (disabled) return;
    clearTimeout(hoverTimer.current);
    clearTimeout(exitTimer.current);
    if (dismissCurrent !== close) dismissCurrent?.();
    dismissCurrent = close;
    activeMethod.current = method;
    setOpen(method);
  };

  useEffect(() => () => {
    clearTimeout(hoverTimer.current);
    clearTimeout(exitTimer.current);
    clearTimeout(touchTimer.current);
    activeMethod.current = null;
    if (dismissCurrent === close) dismissCurrent = undefined;
  }, [close, disabled]);

  useEffect(() => {
    if (!open || disabled) return;
    const containsTarget = (target: EventTarget | null) =>
      target instanceof Element && (
        anchor.current?.contains(target) ||
        panel.current?.contains(target) ||
        target.closest(".modal-backdrop")?.querySelector(PLAYLIST_DIALOG)
      );
    const onOutside = (event: Event) => {
      if (!containsTarget(event.target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || document.querySelector(PLAYLIST_DIALOG)) return;
      event.preventDefault();
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      close();
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [close, disabled, open]);

  const startHover = (event: PointerEvent) => {
    if (disabled || event.pointerType !== "mouse" || Date.now() < hoverBlockedUntil.current) return;
    clearTimeout(exitTimer.current);
    if (activeMethod.current) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => show("hover"), HOVER_DELAY_MS);
  };
  const keepHover = () => clearTimeout(exitTimer.current);
  const endHover = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearTimeout(hoverTimer.current);
    clearTimeout(exitTimer.current);
    if (activeMethod.current !== "hover") return;
    exitTimer.current = setTimeout(() => {
      const panelHasFocus = panel.current?.contains(document.activeElement);
      if (activeMethod.current === "hover" && !panelHasFocus && !document.querySelector(PLAYLIST_DIALOG)) close();
    }, HOVER_EXIT_MS);
  };

  const cancelLongPress = () => {
    clearTimeout(touchTimer.current);
    touchOrigin.current = null;
  };
  const touchHandlers = {
    onPointerDown(event: PointerEvent<HTMLAnchorElement>) {
      longPressed.current = false;
      if (disabled || event.pointerType !== "touch" || !event.isPrimary) return;
      touchOrigin.current = { x: event.clientX, y: event.clientY };
      touchTimer.current = setTimeout(() => {
        longPressed.current = true;
        show("touch");
      }, LONG_PRESS_MS);
    },
    onPointerMove(event: PointerEvent<HTMLAnchorElement>) {
      const origin = touchOrigin.current;
      if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 12) cancelLongPress();
    },
    onPointerUp: cancelLongPress,
    onPointerCancel: cancelLongPress,
    onContextMenu(event: MouseEvent<HTMLAnchorElement>) {
      if (!disabled && (touchOrigin.current || longPressed.current)) event.preventDefault();
    },
  };

  return {
    anchor,
    trigger,
    panel,
    open: disabled ? null : open,
    startHover,
    keepHover,
    endHover,
    touchHandlers,
    close,
    toggle: () => activeMethod.current === "button" ? close() : show("button"),
    suppressThumbnailClick(event: MouseEvent<HTMLAnchorElement>) {
      const releasedLongPress = longPressed.current && event.detail > 0;
      longPressed.current = false;
      return releasedLongPress;
    },
  };
}

interface MediaCardDetailsProps extends Pick<ReturnType<typeof useMediaCardDetails>, "anchor" | "trigger" | "panel" | "close" | "open" | "keepHover" | "endHover"> {
  children?: React.ReactNode;
  id: string;
  media: {
    id: string;
    durationSec?: number | null;
    isExternal?: boolean;
    isFavorite?: boolean;
    watchLater?: boolean;
    person?: { id?: string; name: string; profileImage?: string | null } | null;
  };
  playHref: string;
  thumbnailSrc: string | null;
  portrait: boolean;
  vertical: boolean;
  cardTitle: string;
  stage: string;
  date: string;
  dateLabel: string;
  duration: string;
  tags: string[];
  motionOk: boolean;
}

export default function MediaCardDetails({
  id, anchor, trigger, panel, close, open, keepHover, endHover, children,
  media, playHref, thumbnailSrc, portrait, vertical, cardTitle, stage, date, dateLabel, duration, tags, motionOk,
}: MediaCardDetailsProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const source = anchor.current;
    const popup = panel.current;
    if (!source || !popup) return;

    const visualViewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 640px)");
    const tabbar = document.querySelector(".mobile-tabbar");
    const viewportEdges = () => {
      const layout = document.documentElement;
      const left = visualViewport?.offsetLeft ?? 0;
      const top = visualViewport?.offsetTop ?? 0;
      const width = visualViewport?.width ?? layout.clientWidth;
      const bottom = top + (visualViewport?.height ?? layout.clientHeight);
      const nav = mobile.matches ? tabbar?.getBoundingClientRect() : undefined;
      return { left, top, width, bottom: nav?.height ? Math.min(bottom, nav.top) : bottom };
    };
    const position = () => {
      const rect = source.getBoundingClientRect();
      const viewport = viewportEdges();
      const width = mobile.matches
        ? viewport.width
        : Math.min(420, Math.max(310, rect.width + 36), viewport.width - VIEWPORT_GUTTER * 2);
      popup.style.setProperty("width", `${width}px`);
      popup.style.setProperty("max-height", `${Math.max(0, viewport.bottom - viewport.top - VIEWPORT_GUTTER * (mobile.matches ? 1 : 2))}px`);
      let left = mobile.matches ? viewport.left
        : Math.min(Math.max(viewport.left + VIEWPORT_GUTTER, rect.left - (width - rect.width) / 2),
          viewport.left + viewport.width - width - VIEWPORT_GUTTER);
      // Keep the source card's controls reachable while hovering.
      if (open === "hover" && !mobile.matches) {
        const gap = 6;
        if (rect.right + gap + width <= viewport.left + viewport.width - VIEWPORT_GUTTER) {
          left = rect.right + gap;
        } else if (rect.left - gap - width >= viewport.left + VIEWPORT_GUTTER) {
          left = rect.left - gap - width;
        }
      }
      const lowestTop = viewport.bottom - popup.offsetHeight - (mobile.matches ? 0 : VIEWPORT_GUTTER);
      const top = mobile.matches ? lowestTop : Math.min(rect.top - VIEWPORT_GUTTER, lowestTop);
      popup.style.setProperty("left", `${left}px`);
      popup.style.setProperty("top", `${Math.max(viewport.top + VIEWPORT_GUTTER, top)}px`);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    observer.observe(source);
    if (tabbar) observer.observe(tabbar);
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && popup.contains(event.target)) return;
      const rect = source.getBoundingClientRect();
      const viewport = viewportEdges();
      if (rect.bottom <= viewport.top || rect.top >= viewport.bottom || rect.right <= viewport.left ||
          rect.left >= viewport.left + viewport.width) {
        close();
      } else {
        position();
      }
    };
    visualViewport?.addEventListener("resize", position);
    visualViewport?.addEventListener("scroll", position);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      visualViewport?.removeEventListener("resize", position);
      visualViewport?.removeEventListener("scroll", position);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, close, open, panel]);

  useLayoutEffect(() => {
    if (open === "button") closeButton.current?.focus({ preventScroll: true });
  }, [open]);

  const person = media.person;
  const personIdentity = person && <>
    <PersonAvatar person={person} className={`avatar ${styles.detailAvatar}`} />
    <span>{person.name}</span>
  </>;

  return createPortal(
    <section
      id={id}
      ref={panel}
      role="dialog"
      aria-labelledby={`${id}-title`}
      data-archive-details=""
      className={styles.detailPanel}
      onPointerEnter={keepHover}
      onPointerLeave={endHover}
    >
      <div className={styles.detailMedia} data-portrait={portrait || vertical ? "" : undefined}>
        {thumbnailSrc ? (
          <Image src={thumbnailSrc} alt="" fill unoptimized sizes="420px" className={styles.detailImage} />
        ) : (
          <span className={styles.detailFallback}><Icon name="film" size={34} strokeWidth={1.5} /></span>
        )}
        {motionOk && !media.isExternal && <PreviewVideo mediaId={media.id} durationSec={media.durationSec} className={styles.detailPreview} />}
        <Link href={playHref} className={styles.detailPlayArea} aria-label={cardTitle + " 재생"} tabIndex={-1} onClick={close} />
        {duration && <span className={styles.detailDuration}>{duration}</span>}
        {media.isExternal && <span className={styles.detailSource}><Icon name="link" size={12} /> 링크</span>}
        <button
          type="button"
          className={styles.detailClose}
          ref={closeButton}
          aria-label="상세 정보 닫기" title="상세 정보 닫기"
          onClick={() => {
            trigger.current?.focus({ preventScroll: true });
            close();
          }}
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      <div className={styles.detailBody}>
        <div className={styles.detailActions}>
          <Link href={playHref} className="btn btn-primary btn-sm" onClick={close}><Icon name="play" size={14} /> 재생</Link>
          <FavoriteButton mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} />
          {media.watchLater !== undefined && <WatchLaterButton mediaId={media.id} initialSaved={media.watchLater} />}
          <AddToPlaylist mediaId={media.id} />
          <AddToInstantQueue id={media.id} />
        </div>
        <h3 id={`${id}-title`} className={styles.detailTitle}>{cardTitle}</h3>
        {stage && <p className={styles.detailStage}>{stage}</p>}
        {(person || date) && (
          <div className={styles.detailFacts}>
            {person?.id ? (
              <Link className={styles.detailPerson} href={`/persons/${person.id}`} onClick={close}>{personIdentity}</Link>
            ) : person && <span className={styles.detailPerson}>{personIdentity}</span>}
            {date && <span className={styles.detailDate}><Icon name="calendar" size={14} />{dateLabel} {date}</span>}
          </div>
        )}
        {tags.length > 0 && <StickerTags names={tags} max={5} />}
        {children}
      </div>
    </section>,
    document.body,
  );
}
