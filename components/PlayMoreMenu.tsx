"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Icon from "@/components/Icon";
import MediaVisibilityButton from "@/components/MediaVisibilityButton";
import UpgradeToLocalButton from "@/components/UpgradeToLocalButton";
import { requestConvertToLink } from "@/components/ConvertToLinkButton";
import { nextMenuIndex, useReturnFocus } from "@/lib/popup-focus";

interface PlayMoreMenuProps {
  mediaId: string;
  canEdit: boolean;
  hasLyrics: boolean;
  isHidden: boolean;
  sourceUrl?: string | null;
  /** 링크로 전환 항목 표시. 확인 창은 페이지의 ConvertToLinkButton(trigger="menu")이 띄운다 */
  canConvertToLink?: boolean;
  canUpgrade?: boolean;
}

const subscribeNothing = () => () => {};

/** 재생 화면의 보조 관리 액션(가사 등록·수정·원본 보기·링크로 전환·숨기기)을 묶는 더보기 드롭다운 */
export default function PlayMoreMenu({
  mediaId,
  canEdit,
  hasLyrics,
  isHidden,
  sourceUrl,
  canConvertToLink = false,
  canUpgrade = false,
}: PlayMoreMenuProps) {
  const [open, setOpen] = useState(false);
  const isClient = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 메뉴는 body 끝에 붙으므로 Tab으로는 닿지 않는다. 열리면 첫 항목에 포커스를 두고, 닫히면 더보기 버튼으로 돌려준다
  useReturnFocus(open);

  useLayoutEffect(() => {
    if (!open) return;
    const alignMenu = () => {
      const wrap = wrapRef.current;
      const menu = menuRef.current;
      if (!wrap || !menu) return;
      const btnRect = wrap.getBoundingClientRect();
      const menuWidth = menu.offsetWidth || 184;
      const btnCenter = btnRect.left + btnRect.width / 2;
      const preferredLeft = btnCenter > window.innerWidth / 2
        ? btnRect.right - menuWidth
        : btnRect.left;
      const maxLeft = Math.max(12, window.innerWidth - menuWidth - 12);
      const clampedLeft = Math.max(12, Math.min(maxLeft, preferredLeft));
      menu.style.left = `${clampedLeft}px`;
      menu.style.right = "auto";

      // 모바일 하단 탭바(약 64px) 또는 화면 위/아래로 잘리지 않도록 공간에 맞춰 배치하고 내부 스크롤을 허용한다
      const bottomMargin = window.innerWidth <= 640 ? 68 : 12;
      const topMargin = 12;
      const spaceBelow = Math.max(0, window.innerHeight - bottomMargin - btnRect.bottom - 8);
      const spaceAbove = Math.max(0, btnRect.top - topMargin - 8);
      const menuHeight = menu.scrollHeight || 180;
      const openAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(0, Math.floor(openAbove ? spaceAbove : spaceBelow));
      menu.style.maxHeight = `${maxHeight}px`;
      const renderedHeight = Math.min(menuHeight, maxHeight);
      const top = openAbove
        ? Math.max(topMargin, btnRect.top - renderedHeight - 8)
        : btnRect.bottom + 8;
      menu.style.top = `${top}px`;
      menu.style.bottom = "auto";
    };
    alignMenu();
    window.addEventListener("resize", alignMenu);
    window.addEventListener("scroll", alignMenu, { passive: true });
    return () => {
      window.removeEventListener("resize", alignMenu);
      window.removeEventListener("scroll", alignMenu);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const menuItems = () => [...(menuRef.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)") ?? [])];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key === "Tab" && menuRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        setOpen(false);
        return;
      }
      const items = menuItems();
      const next = nextMenuIndex(items.indexOf(document.activeElement as HTMLElement), items.length, e.key);
      if (next !== null && (menuRef.current?.contains(document.activeElement) || wrapRef.current?.contains(document.activeElement))) {
        e.preventDefault();
        items[next].focus({ preventScroll: true });
      }
    };
    menuItems()[0]?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const trimmedSourceUrl = sourceUrl?.trim() ?? "";
  const hasSafeSourceUrl = Boolean(trimmedSourceUrl && /^https?:\/\//i.test(trimmedSourceUrl));

  if (!canEdit && !hasSafeSourceUrl) return null;

  return (
    <div className="play-more-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="추가 관리 메뉴"
      >
        <Icon name="moreHorizontal" size={16} />
        <span>더보기</span>
      </button>

      {isClient && (open || (canEdit && canUpgrade)) && createPortal(
        <div className="play-more-menu" ref={menuRef} role="menu" hidden={!open}>
          {canEdit && !hasLyrics && (
            <Link
              href={`/edit/${mediaId}#edit-lyrics-title`}
              className="nav-drawer-item"
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <Icon name="captions" size={16} />
              가사 등록
            </Link>
          )}
          {canEdit && (
            <Link
              href={`/edit/${mediaId}`}
              className="nav-drawer-item"
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <Icon name="pencil" size={16} />
              수정
            </Link>
          )}
          {hasSafeSourceUrl && (
            <a
              href={trimmedSourceUrl}
              target="_blank"
              rel="noreferrer"
              className="nav-drawer-item"
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <Icon name="externalLink" size={16} />
              원본 보기
            </a>
          )}
          {canEdit && canUpgrade && (
            <div className="play-more-upgrade">
              <UpgradeToLocalButton mediaId={mediaId} compact />
            </div>
          )}
          {canEdit && (
            <div className="play-more-divider">
              {canConvertToLink && (
                <button
                  type="button"
                  className="nav-drawer-item danger"
                  role="menuitem"
                  title="PC의 영상 파일을 삭제하고 원본 링크 스트리밍 모드로 전환합니다"
                  onClick={() => {
                    setOpen(false);
                    // 확인 창이 닫힌 뒤 돌아올 곳이 사라지는 메뉴 항목이 아니라 더보기 버튼이 되도록 먼저 옮겨 둔다
                    wrapRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
                    requestConvertToLink(mediaId);
                  }}
                >
                  <Icon name="link" size={16} />
                  링크로 전환 (파일 삭제)
                </button>
              )}
              <MediaVisibilityButton mediaId={mediaId} isHidden={isHidden} leavePage />
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
