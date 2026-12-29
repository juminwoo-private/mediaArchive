"use client";

/* External chart thumbnails are displayed directly and never proxied to the library. */
/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import Icon from "@/components/Icon";
import ItemThumbnail from "@/components/ItemThumbnail";
import { chartAnchor, chartCheckTime, chartDay, chartWeekLabel, nextChartPeriod } from "@/lib/music-chart-schedule";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ChartData, ChartEntry, ChartPortrait, ChartTerm, ChartVideo } from "@/lib/music-charts";
import styles from "./MusicChartTimeline.module.css";

const labels = { week: "주간", month: "월간" };
const day = 86_400_000;
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hourCycle: "h23", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

function weekLabel(row: ChartEntry) {
  return chartWeekLabel(row.date);
}

const dotted = (date: string) => date.replaceAll("-", ".");
const musicKey = (entry: ChartEntry) => entry.title + "\n" + entry.artist;

function dateIndex(rows: ChartEntry[], date: string | undefined) {
  if (!date) return rows.length - 1;
  return Math.max(0, rows.findLastIndex(row => row.date <= date || chartAnchor(row.date).slice(0, 7) === date));
}

function songSearchTitle(title: string) {
  const withoutCredits = title.replace(/\s*\((?:feat(?:uring)?|ft|prod|with)\b.*$/i, "").trim();
  const primaryTitle = withoutCredits.match(/^(.+?)\s+\([a-z][^()]*\)$/i)?.[1];
  if (primaryTitle && /[가-힣]/.test(primaryTitle)) return primaryTitle;
  return withoutCredits || title;
}

function consecutive(a: ChartEntry, b: ChartEntry, term: ChartTerm) {
  if (musicKey(a) !== musicKey(b)) return false;
  if (term === "week") return Date.parse(b.date) - Date.parse(a.end) === day;
  const [year, month] = a.date.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7) === b.date;
}

type TimelineProps = {
  data: ChartData;
  saved: Record<string, string>;
  people: Record<string, string>;
  videos: Record<string, ChartVideo>;
  portraits: Record<string, ChartPortrait>;
  canRefresh: boolean;
  initialTerm: ChartTerm;
  initialDate?: string;
};

export default function MusicChartTimeline({ data: firstData, saved: firstSaved, people: firstPeople, videos, portraits, canRefresh, initialTerm, initialDate }: TimelineProps) {
  const [data, setData] = useState(firstData);
  const [saved, setSaved] = useState(firstSaved);
  const [people, setPeople] = useState(firstPeople);
  const [term, setTerm] = useState(initialTerm);
  const [selection, setSelection] = useState(initialDate);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [connectionFailed, setConnectionFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(firstData.asOf);
  const revision = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; index: number } | null>(null);
  const wheel = useRef({ accumulated: 0, last: -Infinity, lastStep: -Infinity });
  const rows = data[term];
  const index = dateIndex(rows, selection);
  const row = rows[index];
  const upcoming = nextChartPeriod(rows.at(-1)!.end, now);
  const delayed = connectionFailed || data.delayed[term];
  const year = chartAnchor(row.date).slice(0, 4);
  const weekly = term === "week";
  const yearStarts = new Map<string, number>();
  rows.forEach((entry, i) => {
    const year = chartAnchor(entry.date).slice(0, 4);
    if (!yearStarts.has(year)) yearStarts.set(year, i);
  });
  const video = videos[musicKey(row)];
  const portrait = portraits[row.artist];
  const personId = Object.hasOwn(people, row.artist) ? people[row.artist] : undefined;
  const canShowPortrait = portrait?.image && !failedImages.has(portrait.image);
  const highResVideo = video ? `https://i.ytimg.com/vi/${video.id}/maxresdefault.jpg` : undefined;
  const videoImage = [highResVideo, video?.image].find(image => image && !failedImages.has(image));
  const albumImage = row.artwork?.image && !failedImages.has(row.artwork.image) ? row.artwork.image : null;
  const alternateCover = row.cover && !failedImages.has(row.cover) ? row.cover : null;
  const artwork = videoImage || albumImage;
  const albumCredit = albumImage ? row.artwork?.credit : alternateCover ? "써클차트" : null;
  const libraryId = video ? saved[video.id] : undefined;
  const official = video ? `https://www.youtube.com/watch?v=${video.id}` : null;
  const external = official ?? `https://music.youtube.com/search?q=${encodeURIComponent(row.artist + " " + row.title)}`;
  const dateTitle = weekly ? `${year}년 ${weekLabel(row)}` : dotted(row.date);
  const range = `${dotted(row.date)} – ${dotted(row.end)}`;
  let start = index;
  let end = index;
  while (start > 0 && consecutive(rows[start - 1], rows[start], term)) start--;
  while (end + 1 < rows.length && consecutive(rows[end], rows[end + 1], term)) end++;
  const neighboringStart = Math.max(0, Math.min(index - 2, rows.length - 5));

  function choose(target: number) {
    const next = Math.max(0, Math.min(target, rows.length - 1));
    setSelection(next === rows.length - 1 ? undefined : chartAnchor(rows[next].date));
  }

  function changeTerm(next: ChartTerm) {
    if (term === next) return;
    drag.current = null;
    setNotice("");
    setTerm(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    const publicationDelay = 10 * 60_000;
    let lastRead = Date.now();
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden || lastRead >= chartCheckTime(Date.now(), publicationDelay)) return;
      busy = true;
      const request = revision.current;
      lastRead = Date.now();
      try {
        const response = await fetch("/api/discover/charts", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const next = await response.json() as { data: ChartData; saved: Record<string, string>; people: Record<string, string> };
        if (!controller.signal.aborted && request === revision.current) {
          setNotice("");
          setData(next.data);
          setSaved(next.saved);
          setPeople(next.people);
          setConnectionFailed(false);
        }
      } catch {
        if (!controller.signal.aborted && request === revision.current) {
          setConnectionFailed(true);
        }
      } finally {
        busy = false;
      }
    };
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const now = Date.now();
      // Update local labels at midnight/noon without making additional chart requests.
      const nextTick = Math.min(chartCheckTime(now) + chartDay,
        chartCheckTime(now, chartDay / 2) + chartDay, chartCheckTime(now, publicationDelay) + chartDay);
      timer = setTimeout(() => {
        setNow(Date.now());
        void refresh();
        schedule();
      }, nextTick - now);
    };
    schedule();
    const onVisible = () => { setNow(Date.now()); void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const element = panel.current;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY)
        * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
      if (!delta) return;
      const now = performance.now();
      const motion = wheel.current;
      if (now - motion.last > 160 || Math.sign(delta) !== Math.sign(motion.accumulated)) motion.accumulated = 0;
      motion.accumulated += delta;
      motion.last = now;
      const target = Math.max(0, Math.min(index + Math.sign(delta), rows.length - 1));
      if (target === index) return;
      event.preventDefault();
      if (now - motion.lastStep < 130 || Math.abs(motion.accumulated) < 36) return;
      setSelection(target === rows.length - 1 ? undefined : chartAnchor(rows[target].date));
      motion.lastStep = now;
      motion.accumulated = 0;
    };
    element?.addEventListener("wheel", onWheel, { passive: false });
    return () => element?.removeEventListener("wheel", onWheel);
  }, [index, rows]);

  function pointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("a,button,input")) return;
    drag.current = { id: event.pointerId, x: event.clientX, index };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLElement>) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    const step = Math.max(44, Math.min(86, event.currentTarget.clientWidth / 8));
    choose(drag.current.index + Math.round((drag.current.x - event.clientX) / step));
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).closest("input")) return;
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    choose(target);
  }

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    setNotice("");
    const request = ++revision.current;
    try {
      const response = await fetch("/api/discover/charts?term=" + term, { method: "POST" });
      if (!response.ok) throw new Error();
      const next = await response.json() as Pick<TimelineProps, "data" | "saved" | "people">;
      if (request !== revision.current) return;
      // Ignore cached GET responses that started while the forced refresh ran.
      revision.current++;
      const latest = next.data[term].at(-1)!;
      const added = latest.key !== rows.at(-1)!.key;
      setData(next.data);
      setNow(next.data.asOf);
      setPeople(next.people);
      setSaved(next.saved);
      setConnectionFailed(false);
      setNotice(labels[term] + (added ? " 새 차트 반영 완료" : " 확인 완료 · 새 발표 없음"));
    } catch {
      setNotice(labels[term] + " 확인 실패 · 저장된 차트를 표시합니다.");
    } finally {
      setChecking(false);
    }
  }

  function imageError(image: string) {
    setFailedImages(images => new Set([...images, image]));
  }

  return <div className={styles.timeline}>
    <div className="page-header">
      <h1 className="page-title">인기곡 연대기</h1>
      <div className={styles.modes} role="group" aria-label="차트 집계 단위">
        {(["week", "month"] as const).map(mode => <button key={mode} type="button" className="chip"
          aria-pressed={mode === term} onClick={() => changeTerm(mode)}>{labels[mode]}</button>)}
      </div>
    </div>
    <div className={styles.updates}>
      <div role="status">
        <strong>{delayed ? "차트 연결 지연 · 저장된 차트 표시" : upcoming.label + (upcoming.waiting ? " 발표 대기" : " 집계 중")}</strong>
        <span>다음 자동 확인 {clock.format(chartCheckTime(now) + chartDay)} KST</span>
        {notice && <span>{notice}</span>}
      </div>
      {canRefresh && <button type="button" className="btn btn-secondary btn-sm" disabled={checking}
        onClick={checkNow}>{checking ? "확인 중…" : labels[term] + " 새로고침"}</button>}
    </div>
    <div className={`card ${styles.panel}`} ref={panel} onKeyDown={keyboard}>
      <article data-art-tone="chart" className={styles.stage} tabIndex={0} aria-label="선택한 시기의 인기곡"
        onPointerDown={pointerDown} onPointerMove={pointerMove}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}>
        {artwork && <img className={styles.artGlow} key={"glow-" + artwork} src={artwork} alt="" aria-hidden="true" draggable={false} />}
        <div className={styles.info}>
          <a className={styles.eyebrow} href={row.source} target="_blank" rel="noreferrer"
            aria-label={`써클차트 ${labels[term]} 디지털 1위 원문 보기 (새 창)`}>
            <Icon name="trophy" size={15} />써클차트 · {labels[term]} 디지털 1위<Icon name="externalLink" size={12} />
          </a>
          <p className={styles.date}>{dateTitle}</p>
          {weekly && <p className={styles.dateRange}>{range}</p>}
          <h2 className={row.title.length > 14 ? styles.long : undefined}>{row.title}</h2>
          <p className={styles.artist}>
            {personId ? <Link className={styles.artistLink} href={`/persons/${encodeURIComponent(personId)}`} prefetch={false}
              aria-label={`${row.artist} 인물 허브 보기`}>{row.artist}<Icon name="chevronRight" size={16} /></Link> : row.artist}
          </p>
          {end > start && <p className={styles.streak}>{end - start + 1}{weekly ? "주" : "개월"} 연속 1위</p>}
          <div className={styles.links}>
            <Link className="btn btn-ghost" href={"/discover/timeline?date=" + chartAnchor(row.date).slice(0, 7)}>이달의 보관함</Link>
            {libraryId
              ? <Link className="btn btn-primary" href={`/play/${libraryId}`}><Icon name="play" size={15} />보관함에서 재생</Link>
              : <a className="btn btn-primary" href={external} target="_blank" rel="noreferrer">{official ? "YouTube에서 영상 보기" : "YouTube Music에서 찾기"}<Icon name="externalLink" size={14} /></a>}
            <Link className="btn btn-secondary" href={`/library?${new URLSearchParams({ q: songSearchTitle(row.title) })}`}>
              <Icon name="search" size={15} />보관함에서 곡 검색
            </Link>
          </div>
        </div>
        <div className={styles.art} data-portrait={Boolean(canShowPortrait)}>
          <figure className={styles.still} data-cover={Boolean(albumImage && !videoImage)}>
            {artwork ? <img key={artwork} src={artwork} alt={row.title + (videoImage ? " 영상 대표 이미지" : " 앨범 표지")}
              draggable={false} onError={() => imageError(artwork)}
              onLoad={event => { if (Math.min(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight) < 300) imageError(artwork); }} />
              : <div className={styles.fallback} aria-hidden="true">
                <div className={styles.record} />
                <div className={styles.sleeve}>
                  {alternateCover && <img src={alternateCover} alt="" draggable={false} onError={() => imageError(alternateCover)} />}
                </div>
              </div>}
            <figcaption>{videoImage ? "영상 · " + video.channel : albumCredit ? "앨범 표지 · " + albumCredit : "써클차트 1위"}</figcaption>
          </figure>
          {canShowPortrait && <figure className={styles.portrait} data-wide={row.artist === "NewJeans"}>
            <img key={portrait.image} src={portrait.image} alt={row.artist + " 아티스트 이미지"}
              draggable={false} onError={() => imageError(portrait.image)} />
            <figcaption>{row.artist}</figcaption>
          </figure>}
        </div>
      </article>
      <nav className={styles.navigation} aria-label="시기별 타임라인">
        <div className={styles.controls}>
          <div className={styles.period}><strong>{dateTitle}</strong><span>좌우 드래그 · 휠<span className="hide-mobile"> · 누른 뒤 ←/→ 키</span>로 이동</span></div>
          <div>
            <button className="btn btn-secondary" type="button" disabled={index === 0} onClick={() => choose(index - 1)} aria-label={weekly ? "이전 주" : "이전 달"} title={weekly ? "이전 주" : "이전 달"}><Icon name="chevronLeft" size={16} /></button>
            <button className="btn btn-secondary" type="button" disabled={index === rows.length - 1} onClick={() => choose(index + 1)} aria-label={weekly ? "다음 주" : "다음 달"} title={weekly ? "다음 주" : "다음 달"}><Icon name="chevronRight" size={16} /></button>
          </div>
        </div>
        <input className={styles.range} type="range" min={0} max={rows.length - 1} step={1} value={index}
          aria-label="집계 기간 선택" aria-valuetext={`${dateTitle} · ${row.title} · ${row.artist}`}
          onChange={event => choose(Number(event.target.value))} />
        <div className={styles.years} aria-label="연도 바로 가기">
          {[...yearStarts].map(([label, target]) => <button type="button" key={label}
            aria-current={year === label ? "date" : undefined} onClick={() => choose(target)}>{label}</button>)}
        </div>
        {weekly && <div className={styles.nearby} aria-label="가까운 주의 1위곡">
          {rows.slice(neighboringStart, neighboringStart + 5).map((entry, i) => {
            const entryIndex = neighboringStart + i;
            const previous = rows[entryIndex - 1];
            const startsRun = !previous || !consecutive(previous, entry, "week");
            const cover = entry.artwork?.image || entry.cover || videos[musicKey(entry)]?.image;
            return <button type="button" key={entry.key} aria-pressed={entry.key === row.key}
              aria-label={`${chartAnchor(entry.date).slice(0, 4)}년 ${weekLabel(entry)} · ${entry.title} · ${entry.artist}`}
              title={`${entry.title} · ${entry.artist}`} onClick={() => choose(entryIndex)}>
              {startsRun && <ItemThumbnail className={styles.nearbyCover} src={cover} icon="listVideo" />}
              <div className={styles.nearbyText}>
                <small>{weekLabel(entry)}</small><strong>{entry.title}</strong><span>{entry.artist}</span>
              </div>
            </button>;
          })}
        </div>}
      </nav>
    </div>
    <div className={styles.credit}>
      <span>{dotted(rows[0].date)} — {dotted(rows.at(-1)!.end)} · {rows.length}{weekly ? "주" : "개월"}</span>
      <span role="status">{connectionFailed || data.delayed[term] ? "차트 연결 지연 · 저장된 차트 표시" :
        data.checkedAt[term] ? "자동 갱신 · 최근 확인 " + clock.format(data.checkedAt[term]) + " KST" : "저장된 차트 표시"}</span>
      <details>
        <summary>선정 기준 · 이미지 출처</summary>
        <p>써클차트 디지털 종합은 스트리밍, 다운로드, BGM, V컬러링에 가중치를 부여해 집계합니다.</p>
        <p>주간 차트는 일요일부터 토요일까지 중 나흘 이상이 속한 달로 표시합니다. 해당 달의 첫 수요일이 포함된 주부터 1주차입니다.</p>
        <p>서버는 매일 낮 12시(한국시간)에 써클차트를 확인합니다. 서버가 꺼져 확인을 놓쳤으면 다시 켤 때 발표된 주간·월간 1위곡을 가져옵니다.</p>
        {canShowPortrait && <p>아티스트 이미지 · <a href={portrait.source} target="_blank" rel="noreferrer">{portrait.credit}</a>
          {portrait.licenseUrl && <> · <a href={portrait.licenseUrl} target="_blank" rel="noreferrer">{portrait.license}</a> · 화면에 맞게 크기 및 표시 영역 조정</>}</p>}
        {videoImage && <p>영상 이미지 · <a href={official!} target="_blank" rel="noreferrer">{video.channel} · {video.title}</a></p>}
        {!videoImage && albumCredit && <p>앨범 표지 · <a href={albumImage ? row.artwork?.source : row.source} target="_blank" rel="noreferrer">{albumCredit}</a></p>}
      </details>
    </div>
  </div>;
}
