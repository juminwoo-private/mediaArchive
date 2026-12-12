"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDuration } from "@/lib/format-media";
import { useQualityCover } from "@/lib/use-quality-cover";
import Image from "next/image";
import Icon from "./Icon";
import styles from "./ArchiveTimeline.module.css";

type Period = { month: string; count: number; song: string | null };
type Person = { id: string; name: string };
type Clip = { id: string; title: string; image: string | null; external: boolean; person: Person | null;
  recordedAt: string | null; createdAt: string; durationSec: number | null };

function ClipTile({ clip }: { clip: Clip }) {
  const { thumb, inspectCover, failCover } = useQualityCover(clip.id, clip.image, clip.external);
  return <article className={styles.clip}>
    <Link href={"/play/" + clip.id}>
      <span className={styles.image}>
        {thumb ? <Image src={thumb} alt="" fill unoptimized onLoad={e => inspectCover(e.currentTarget)} onError={failCover} />
          : <Icon name="film" size={30} />}
        {clip.durationSec ? <small>{formatDuration(clip.durationSec)}</small> : null}
      </span>
      <strong>{clip.title}</strong>
    </Link>
    <div>{clip.person && <Link href={"/persons/" + clip.person.id}>{clip.person.name} · </Link>}
      {clip.recordedAt ? "촬영 " : "추가 "}{new Date(clip.recordedAt ?? clip.createdAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}
    </div>
  </article>;
}

function MonthGrid({ query }: { query: string }) {
  const [rows, setRows] = useState<Clip[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/discover/timeline?" + query, { signal: controller.signal });
        if (!res.ok) throw Error();
        const result = await res.json();
        if (!controller.signal.aborted) setRows(result);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }, 130);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, retry]);
  if (failed) return <button className="btn btn-secondary" onClick={() => { setFailed(false); setRetry(r => r+1); }}>영상을 불러오지 못했습니다. 다시 시도</button>;
  return <div className={styles.grid} aria-busy={!rows}>
    {rows ? rows.map(clip => <ClipTile key={clip.id} clip={clip} />)
      : Array.from({ length: 4 }, (_, i) => <div className={"skeleton " + styles.image} key={i} />)}
  </div>;
}

export default function ArchiveTimeline({ periods, people, person, date }: {
  periods: Period[]; people: Person[]; person: string; date: string;
}) {
  const router = useRouter();
  const [index, setIndex] = useState(() => date ? Math.max(0, periods.findLastIndex(p => p.month <= date)) : periods.length - 1);
  const [page, setPage] = useState(0);
  const [moved, setMoved] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const period = periods[index];
  const lastWheel = useRef(-Infinity);
  useEffect(() => {
    if (!moved || !period) return;
    const next = new URL(location.href);
    next.searchParams.set("date", period.month);
    window.history.replaceState(null, "", next);
  }, [moved, period]);
  const years = [...new Set(periods.map(p => p.month.slice(0, 4)))];
  const max = Math.max(1, ...periods.map(p => p.count));
  function choose(i: number) {
    setIndex(i);
    setMoved(true);
    setPage(0);
  }
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    let delta = 0;
    function onWheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const next = index + Math.sign(d);
      if (!d || !periods[next]) return;
      e.preventDefault();
      if (e.timeStamp - lastWheel.current < 120) return;
      delta += d * (e.deltaMode ? 20 : 1);
      if (Math.abs(delta) >= 32) { lastWheel.current = e.timeStamp; delta = 0; choose(next); }
    }
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [index, periods]);
  const query = new URLSearchParams({ month: period?.month ?? "", person, page: String(page) }).toString();
  return <section>
    <header className="page-header"><h1 className="page-title">보관함 연대기</h1>
      <select className={"input-field " + styles.select} aria-label="인물별 활동 보기" value={person}
        onChange={e => router.push("/discover/timeline?" + new URLSearchParams({ person: e.target.value, date: period?.month ?? "" }))}>
        <option value="">모든 인물</option>
        {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </header>
    {period ? <>
      <div className={"card " + styles.panel}>
        {!moved && date && date !== period.month && <p>선택한 달에 영상이 없어 다른 달을 표시합니다.</p>}
        <div className={styles.top}>
          <div aria-live="polite"><h2>{period.month.slice(0,4)}년 {Number(period.month.slice(5))}월</h2>
            <span>영상 {period.count.toLocaleString()}개 · 촬영일이 없으면 추가일 기준</span></div>
          {period.song && <Link className={styles.song} href={"/discover/charts?view=month&date=" + period.month}>
            <small>이달의 1위 ↗</small><strong>{period.song}</strong></Link>}
        </div>
        <div className={styles.rail} ref={rail}>
          {periods.map((p,i) => <i key={p.month} data-active={index === i} style={{ height: (16 + 80 * Math.sqrt(p.count / max)) + "%" }} />)}
          <input type="range" min="0" max={periods.length - 1} value={index} aria-label="영상이 있는 달 이동" aria-valuetext={period.month}
            onChange={e => choose(Number(e.target.value))} />
        </div>
        <div className={styles.years}>{years.map(y => <button key={y} className="chip" aria-pressed={period.month.startsWith(y)}
          onClick={() => choose(periods.findIndex(p => p.month.startsWith(y)))}>{y}</button>)}</div>
        <p>막대를 드래그하거나 휠로 이동하세요. 막대 높이는 영상 수를 나타냅니다.</p>
      </div>
      <MonthGrid key={query} query={query} />
      {period.count > 12 && <div className={styles.pages}>
        <button className="btn btn-secondary" disabled={!page} onClick={() => setPage(page-1)}>이전</button>
        {page + 1} / {Math.ceil(period.count / 12)}
        <button className="btn btn-secondary" disabled={(page+1)*12 >= period.count} onClick={() => setPage(page+1)}>다음</button>
      </div>}
    </> : <p>표시할 영상이 없습니다. <Link href="/library">보관함 보기</Link></p>}
  </section>;
}
