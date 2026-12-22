"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./MusicChartTimeline.module.css";

const links = [
  { href: "/discover", label: "인물별 영상" },
  { href: "/discover/archive", label: "보관함 탐색" },
  { href: "/discover/charts", label: "인기곡 연대기" },
  { href: "/discover/timeline", label: "보관함 연대기" },
  { href: "/discover/stages", label: "무대 영상 도감" },
];

export default function DiscoverTabs() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);

  // 휴대폰에서는 한 줄로 밀어 본다. 지금 탭이 가려지지 않게 가운데로 옮긴다
  useEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav.current && active) nav.current.scrollLeft = active.offsetLeft - (nav.current.clientWidth - active.offsetWidth) / 2;
  }, [path]);

  return <nav ref={nav} className={styles.sections} aria-label="영상 탐색">
    {links.map(({ href, label }) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
      {label}
    </Link>)}
  </nav>;
}
