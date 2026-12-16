"use client";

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
  return <nav className={styles.sections} aria-label="영상 탐색">
    {links.map(({ href, label }) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
      {label}
    </Link>)}
  </nav>;
}
