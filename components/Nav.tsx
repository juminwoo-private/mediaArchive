"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/app/providers";
import Icon, { type IconName } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { onDownloadDone, useDownloads } from "@/lib/use-downloads";
import { startVisit } from "@/lib/use-new-since";
import SecretModeToggle from "@/components/SecretModeToggle";
import CommandPalette from "@/components/CommandPalette";
import WorkCenter from "@/components/WorkCenter";
import MobileShortcuts, { useMobileShortcuts } from "@/components/MobileShortcuts";
import ThemeQuickSwitch from "@/components/ThemeQuickSwitch";

import LoginLink from "@/components/LoginLink";
import { activeNavHref } from "@/lib/nav-context";
import { cleanupPwaOnLogout } from "@/lib/pwa-install";

interface NavLink {
  href: string;
  label: string;
  icon: IconName;
  /** 로그인해야 보이는 메뉴 / 관리자에게만 보이는 메뉴 */
  access?: "user" | "admin";
  /** 로그인 상태의 데스크톱 헤더에서는 프로필 메뉴 안으로 (헤더를 콘텐츠 메뉴만으로 가볍게) */
  inUserMenu?: boolean;
}

const LINKS: NavLink[] = [
  { href: "/", label: "홈", icon: "home" },
  { href: "/library", label: "보관함", icon: "photoCards" },
  { href: "/shorts", label: "쇼츠", icon: "verticalVideo" },
  { href: "/lookbook", label: "무대 룩북", icon: "image" },
  { href: "/versus", label: "무대 VS", icon: "zap", inUserMenu: true },
  { href: "/discover", label: "영상 탐색", icon: "search" },
  { href: "/assistant", label: "AI 큐레이터", icon: "sparkles" },
  { href: "/playlists", label: "재생목록", icon: "listVideo", access: "user" },
  { href: "/history", label: "나의 시청", icon: "clock", access: "user", inUserMenu: true },
  { href: "/stats", label: "나의 리포트", icon: "barChart", access: "user", inUserMenu: true },
  { href: "/downloads", label: "다운로드", icon: "download", access: "user", inUserMenu: true },
  { href: "/manage", label: "분류 관리", icon: "tag", access: "admin", inUserMenu: true },
  { href: "/settings", label: "설정", icon: "settings", inUserMenu: true },
];

const roleLabel = (role: string) => (role === "ADMIN" ? "관리자" : "일반 사용자");

// 모바일 하단 탭에 바로 두는 메뉴
const TAB_HREFS = new Set(["/", "/shorts", "/library", "/playlists"]);
const subscribeNothing = () => () => {};

function NavContent({ search }: { search?: Pick<URLSearchParams, "get"> }) {
  const session = useSession();
  const pathname = usePathname();
  const onHome = pathname === "/";
  const onSharedVideo = pathname?.startsWith("/v/") ?? false;
  const router = useRouter();
  const toast = useToast();
  const { active: activeDownloads } = useDownloads(Boolean(session), onHome, "summary");
  const routeKey = pathname ?? "__root__";
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const open = drawerPath === routeKey;
  const menuOpen = menuPath === routeKey;
  const setOpen = (next: boolean | ((current: boolean) => boolean)) => {
    setDrawerPath(prev => {
      const current = prev === routeKey;
      const value = typeof next === "function" ? next(current) : next;
      return value ? routeKey : null;
    });
  };
  const setMenuOpen = (next: boolean | ((current: boolean) => boolean)) => {
    setMenuPath(prev => {
      const current = prev === routeKey;
      const value = typeof next === "function" ? next(current) : next;
      return value ? routeKey : null;
    });
  };
  const [loggingOut, setLoggingOut] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const alignDropdown = () => {
      const wrap = menuRef.current;
      const drop = dropdownRef.current;
      if (!wrap || !drop) return;
      const rect = wrap.getBoundingClientRect();
      const dropW = drop.offsetWidth || 192;
      const preferredLeft = rect.right - dropW;
      const maxLeft = Math.max(12, window.innerWidth - dropW - 12);
      const clampedLeft = Math.max(12, Math.min(maxLeft, preferredLeft));
      drop.style.left = `${clampedLeft - rect.left}px`;
      drop.style.right = "auto";
    };
    alignDropdown();
    window.addEventListener("resize", alignDropdown);
    return () => window.removeEventListener("resize", alignDropdown);
  }, [menuOpen]);

  const links = LINKS.filter(link =>
    !link.access || (link.access === "user" ? Boolean(session) : session?.role === "ADMIN")
  );
  const headerLinks = session === null
    ? links
    : links.filter(link => TAB_HREFS.has(link.href) || link.href === "/discover" || link.href === "/lookbook" || link.href === "/assistant");
  const userMenuLinks = links.filter(link => link.inUserMenu);
  // 모바일 하단 탭은 탐색·시청 중심으로 두고, 추가·관리는 메뉴에서 연다.
  const { tabs, update } = useMobileShortcuts(session?.id);
  const choices = links.filter(link => !["/", "/library"].includes(link.href));
  const valid = tabs.length === 2 && tabs[0] !== tabs[1] && tabs.every(tab => choices.some(link => link.href === tab));
  const selectedTabs = valid ? tabs : ["/shorts", "/playlists"];
  const tabLinks = session ? ["/", "/library", ...selectedTabs].map(href => links.find(link => link.href === href)!)
    : links.filter(link => TAB_HREFS.has(link.href));
  if (!session) tabLinks.push({ href: "/login", label: "로그인", icon: "logIn" });
  // 포털은 브라우저에서만 만들 수 있다 (서버 렌더링 결과는 탭 바 없음 → 하이드레이션 뒤 표시)
  const isClient = useSyncExternalStore(subscribeNothing, () => true, () => false);

  // 프로필 메뉴: 바깥을 누르거나 Esc로 닫기
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuPath(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuPath(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // 백그라운드 다운로드가 끝나면 어느 화면에 있든 알리고, 목록 화면이 새 영상을 보여주도록 새로고침
  // 다른 탭·창을 보고 있으면 허용된 경우 시스템 알림으로도 알린다
  useEffect(() => onDownloadDone(job => {
    if (onSharedVideo) return;
    const title = job.title ?? "새 영상";
    toast(`저장 완료: ${title}`, "success");
    if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
      const notification = new Notification("저장 완료", { body: title, icon: "/icon-192.png" });
      notification.onclick = () => {
        window.focus();
        if (job.mediaId) {
          router.push(`/play/${encodeURIComponent(job.mediaId)}`);
        }
        notification.close();
      };
    }
    router.refresh();
  }), [onSharedVideo, toast, router]);

  // 방문 기록 + NEW 기준 정하기 (로그인 상태를 알게 된 뒤 한 번, 계정이 바뀌면 다시)
  const visitorId = session === undefined ? undefined : session?.id ?? null;
  useEffect(() => {
    if (visitorId !== undefined) startVisit(visitorId, onHome);
  }, [visitorId, onHome]);

  // 드로어가 열려 있는 동안: 배경 스크롤 잠금, Esc로 닫기, 첫 항목에 포커스
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerPath(null);
        toggleRef.current?.focus();
      }
      if (e.key === "Tab") {
        const controls = drawerRef.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), summary, select");
        if (!controls?.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const close = () => setOpen(false);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await Promise.race([
        cleanupPwaOnLogout(),
        new Promise<void>(resolve => setTimeout(resolve, 2500)),
      ]).catch(() => {});
      const res = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "ngrok-skip-browser-warning": "true" },
      });
      if (!res.ok) throw new Error();
      try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch {}
      close();
      window.location.reload();
    } catch {
      setLoggingOut(false);
      toast("로그아웃에 실패했습니다. 다시 시도해 주세요.", "error");
    }
  };

  const activeHref = activeNavHref(pathname, search);
  const isActive = (href: string) => href === activeHref;
  const profileIsActive = userMenuLinks.some(link => isActive(link.href));
  const drawerIsActive = links.some(link => isActive(link.href)) && !tabLinks.some(link => isActive(link.href));

  const badge = (href: string) =>
    href === "/downloads" && activeDownloads > 0 ? (
      <span className="nav-badge" aria-label={`진행 중 ${activeDownloads}개`}>{activeDownloads}</span>
    ) : null;

  return (
    <>
      {/* Desktop nav */}
      <nav className="nav-desktop" aria-label="주요 메뉴">
        <div className="nav-pill">
          {headerLinks.map(link => (
            <Link
              key={link.href}
              href={link.href}
              className="nav-link-btn"
              aria-current={isActive(link.href) ? "page" : undefined}
            >
              <Icon name={link.icon} size={17} />
              {link.label}
              {badge(link.href)}
            </Link>
          ))}
        </div>
        <span className="nav-divider" aria-hidden="true" />
        <SecretModeToggle />
        {session === undefined ? (
          <span className="skeleton nav-skeleton" aria-hidden="true" />
        ) : session ? (
          <>
            <div className="nav-user-menu" ref={menuRef}>
              <button
                type="button"
                className="nav-user-chip"
                data-active={profileIsActive || undefined}
                onClick={() => setMenuOpen(o => !o)}
                aria-expanded={menuOpen}
                aria-controls="user-menu"
                title={`${session.username} · ${roleLabel(session.role)}`}
                aria-label={`${session.username} 메뉴${activeDownloads > 0 ? ` (다운로드 ${activeDownloads}개 진행 중)` : ""}`}
              >
                <span className="avatar avatar-sm" aria-hidden="true">{session.username.charAt(0)}</span>
                <span className="nav-username">{session.username}</span>
                {session.role === "ADMIN" && <span className="nav-role-badge">관리자</span>}
                {activeDownloads > 0 && <span className="nav-badge" aria-hidden="true">{activeDownloads}</span>}
                <Icon name="chevronDown" size={14} />
              </button>
              {menuOpen && (
                <div id="user-menu" ref={dropdownRef} className="nav-user-dropdown">
                  {userMenuLinks.map(link => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className="nav-drawer-item"
                      onClick={() => setMenuOpen(false)}
                      aria-current={isActive(link.href) ? "page" : undefined}
                    >
                      <Icon name={link.icon} size={17} />
                      {link.label}
                      {badge(link.href)}
                    </Link>
                  ))}
                  {typeof Notification !== "undefined" && Notification.permission === "default" && (
                    <button
                      type="button"
                      className="nav-drawer-item"
                      onClick={() => { setMenuOpen(false); Notification.requestPermission(); }}
                      title="다른 탭을 보고 있을 때 다운로드가 끝나면 알려 드려요"
                    >
                      <Icon name="bell" size={17} />
                      완료 알림 켜기
                    </button>
                  )}
                  <button type="button" className="nav-drawer-item danger" onClick={handleLogout}>
                    <Icon name="logOut" size={17} />
                    로그아웃
                  </button>
                </div>
              )}
            </div>
            <Link href="/add" className="btn btn-primary">
              <Icon name="plus" size={17} strokeWidth={2.5} />
              추가
            </Link>
          </>
        ) : (
          <LoginLink className="btn btn-primary">
            <Icon name="logIn" size={17} />
            로그인
          </LoginLink>
        )}
      </nav>
      <div className="nav-quick-tools">
        {session && (
          <Link href="/add" className="icon-btn hide-desktop" aria-label="영상 추가" title="영상 추가">
            <Icon name="plus" size={18} strokeWidth={2.4} />
          </Link>
        )}
        {session && <WorkCenter key={JSON.stringify(["work", session.id, session.secretMode])} deferDownloads={onHome} />}
        <ThemeQuickSwitch />
        <CommandPalette loggedIn={Boolean(session)} admin={session?.role === "ADMIN"} secretMode={Boolean(session?.secretMode)} key={JSON.stringify(["search", session?.id, session?.secretMode])} />
      </div>

      {/* 모바일: 시크릿 상태는 헤더에, 메뉴는 하단 탭 바의 "메뉴" 탭에서 연다 */}
      {session?.secretMode && <span className="nav-secret-status" title="시크릿 켜짐"><Icon name="lock" size={14} />시크릿 켜짐</span>}

      {/* 하단 탭 바도 헤더(backdrop-filter) 밖 body에 포털로 렌더링. 640px 이하에서만 보인다 */}
      {isClient && !onSharedVideo && createPortal(
        <nav className="mobile-tabbar" aria-label="하단 메뉴">
          {tabLinks.map(link => link.href === "/login" ? (
            <LoginLink key={link.href} className="mobile-tab" aria-current={isActive(link.href) ? "page" : undefined}>
              <Icon name={link.icon} size={21} />
              <span>{link.label}</span>
            </LoginLink>
          ) : (
            <Link
              key={link.href}
              href={link.href}
              className={`mobile-tab${link.href === "/add" ? " is-add" : ""}`}
              aria-current={isActive(link.href) ? "page" : undefined}
            >
              <Icon name={link.icon} size={21} strokeWidth={link.href === "/add" ? 2.5 : undefined} />
              <span>{link.label}</span>
            </Link>
          ))}
          <button
            ref={toggleRef}
            type="button"
            className="mobile-tab"
            data-active={drawerIsActive || undefined}
            onClick={() => setOpen(o => !o)}
            aria-label={activeDownloads > 0 ? `메뉴 열기 (다운로드 ${activeDownloads}개 진행 중)` : "메뉴 열기"}
            aria-expanded={open}
            aria-controls="mobile-nav"
          >
            <Icon name="menu" size={21} />
            <span>메뉴</span>
            {activeDownloads > 0 && <span className="nav-dot" aria-hidden="true" />}
          </button>
        </nav>,
        document.body
      )}

      {/* 헤더의 backdrop-filter가 fixed 요소의 기준 박스가 되지 않도록 body에 포털로 렌더링 */}
      {open && createPortal(
        <>
          <div className="nav-backdrop" onClick={close} aria-hidden="true" />
          <div id="mobile-nav" ref={drawerRef} className="nav-drawer" role="dialog" aria-modal="true" aria-label="메뉴">
            <div className="nav-drawer-top">
              <span className="brand-name">미디어<span className="brand-accent">아카이브</span></span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => { close(); toggleRef.current?.focus(); }}
                aria-label="메뉴 닫기" title="메뉴 닫기"
              >
                <Icon name="x" size={18} />
              </button>
            </div>

            {session && (
              <div className="nav-drawer-user">
                <span className="avatar" aria-hidden="true">{session.username.charAt(0)}</span>
                <div>
                  <strong>{session.username}</strong>
                  <span>{roleLabel(session.role)}</span>
                </div>
              </div>
            )}

            {session && <MobileShortcuts links={choices} tabs={selectedTabs} update={update}
              onError={() => toast("이 기기에서 메뉴를 저장하지 못했습니다.", "error")} />}
            {links.map(link => (
              <Link
                key={link.href}
                href={link.href}
                className="nav-drawer-item"
                onClick={close}
                aria-current={isActive(link.href) ? "page" : undefined}
              >
                <Icon name={link.icon} size={19} />
                {link.label}
                {badge(link.href)}
              </Link>
            ))}

            {session ? (
              <>
                <SecretModeToggle mobile />
                <button type="button" className="nav-drawer-item danger" onClick={handleLogout}>
                  <Icon name="logOut" size={19} />
                  로그아웃
                </button>
                <Link href="/add" className="btn btn-primary btn-lg btn-block nav-drawer-add" onClick={close}>
                  <Icon name="plus" size={18} strokeWidth={2.5} />
                  영상 추가
                </Link>
              </>
            ) : (
              <LoginLink className="btn btn-primary btn-lg btn-block nav-drawer-add" onClick={close}>
                <Icon name="logIn" size={18} />
                로그인
              </LoginLink>
            )}
          </div>
        </>,
        document.body
      )}
    </>
  );
}

function NavWithSearch() {
  const search = useSearchParams();
  return <NavContent search={search} />;
}

export default function Nav() {
  return <Suspense fallback={<NavContent />}><NavWithSearch /></Suspense>;
}
