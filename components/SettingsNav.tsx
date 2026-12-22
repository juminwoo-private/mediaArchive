"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./SettingsNav.module.css";

/** 설정 화면 바로 가기. PC는 왼쪽 메뉴, 좁은 화면은 위쪽에 붙는 한 줄 */
export default function SettingsNav({ items }: { items: { id: string; label: string; short: string }[] }) {
  const list = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(items[0].id);
  const ids = items.map(item => item.id).join();

  // 주소(#trash 등)로 바로 들어오면 위쪽 항목이 뒤늦게 채워져 자리가 밀린다.
  // 화면이 자리잡는 동안(최대 4초, 사용자가 만지면 바로 끝) 그 항목에 맞춰 둔다
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const observer = new ResizeObserver(() => document.getElementById(id)?.scrollIntoView({ behavior: "instant" }));
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      inputs.forEach(name => window.removeEventListener(name, stop));
    };
    const timer = window.setTimeout(stop, 4000);
    inputs.forEach(name => window.addEventListener(name, stop, { passive: true }));
    observer.observe(document.body);
    return stop;
  }, [ids]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const passed = ids.split(",").filter(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= 170);
      setCurrent(passed.at(-1) ?? ids.split(",")[0]);
    };
    const onScroll = () => { frame ||= requestAnimationFrame(update); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [ids]);

  useEffect(() => {
    const active = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (list.current && active) list.current.scrollLeft = active.offsetLeft - (list.current.clientWidth - active.offsetWidth) / 2;
  }, [current]);

  return (
    <nav className={styles.nav} aria-label="설정 바로 가기">
      <div className={styles.list} ref={list}>
        {items.map(item => <a key={item.id} href={`#${item.id}`} aria-current={current === item.id ? "true" : undefined}><span className={styles.long}>{item.label}</span><span className={styles.short}>{item.short}</span></a>)}
      </div>
    </nav>
  );
}
