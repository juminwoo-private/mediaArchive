"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useUiTheme } from "@/lib/use-ui-theme";
import { afterFirstPaint } from "@/lib/after-first-paint";
import { questRank, type QuestCounts } from "@/lib/quest-journal";
import CollectionJournal from "./CollectionJournal";
import Icon from "./Icon";

type Props = { refreshOn: readonly unknown[] };

export default function QuestJournal(props: Props) {
  const { theme } = useUiTheme();
  const mode = theme.themeMode;
  return mode === "quest" || mode === "dragonball" || mode === "chiikawa"
    ? <Journal {...props} mode={mode} /> : null;
}

function Journal({ refreshOn, mode }: Props & { mode: "quest" | "dragonball" | "chiikawa" }) {
  const [counts, setCounts] = useState<QuestCounts | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const started = useRef(false);

  // Server refreshes after a favorite or watched change supply a new feed.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      started.current = true;
      try {
        const res = await fetch("/api/quest-journal", { cache: "no-store", signal });
        if (!res.ok) throw new Error();
        const data: QuestCounts = await res.json();
        if (!signal.aborted) {
          setCounts(data);
          setFailed(false);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    const pending = started.current || retry ? null : afterFirstPaint(() => { void load(); }, 160);
    if (!pending) void load();
    return () => { pending?.cancel(); controller.abort(); };
  }, [refreshOn, retry]);

  if (mode !== "quest") return <CollectionJournal mode={mode} counts={failed ? null : counts}
    failed={failed} retry={() => { setFailed(false); setCounts(null); setRetry(n => n + 1); }} />;

  const rank = counts && !failed ? questRank(counts) : null;
  return <details className="quest-journal">
    <summary>
      <span className="quest-avatar" aria-hidden="true" />
      <span className="quest-rank">{rank ? <>Lv.{rank.level} <span>{rank.title}</span></> : "용사의 모험"}</span>
      {rank && <span className="quest-xp" title={`누적 ${rank.xp} XP · 다음 레벨까지 ${100 - rank.progress} XP`}>
        <span className="quest-meter" aria-hidden="true"><span style={{ width: rank.progress + "%" }} /></span>
        <span>{rank.progress}/100 XP</span>
      </span>}
      <span className="quest-toggle">모험 수첩 <Icon name="chevronDown" size={14} /></span>
    </summary>
    <div className="quest-pages">
      <p>{failed ? <>기록을 불러오지 못했습니다. <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetry(n => n + 1)}>다시 시도</button></>
        : rank ? <>{rank.title} · 누적 {rank.xp.toLocaleString()} XP · 다음 레벨까지 {100 - rank.progress} XP</> : "여정 기록을 읽고 있습니다…"}</p>
      {rank && <div className="quest-journey" aria-hidden="true">
        <div className="quest-path">
          <span style={{ left: rank.progress + "%" }} />
        </div>
      </div>}
      <div className="quest-links">
        <Link href="/library?watched=watched" prefetch={false}><span>완료한 여정</span>다 본 영상 {rank && counts ? counts.completed + "편" : ""}</Link>
        <Link href="/library?fav=1" prefetch={false}><span>보물 상자</span>즐겨찾기 {rank && counts ? counts.favorites + "편" : ""}</Link>
        <Link href="/library?watched=watching" prefetch={false}><span>야영지</span>보는 중인 영상</Link>
        <Link href="/library?watched=unwatched" prefetch={false}><span>미지의 땅</span>안 본 영상</Link>
        <Link href="/discover/stages" prefetch={false}><span>수집 퀘스트</span>무대 영상 도감</Link>
      </div>
      <small>다 본 영상 10 XP · 즐겨찾기 5 XP · 100 XP마다 레벨 상승. 현재 보이는 보관함 기록에 따라 레벨이 달라집니다. <Link href="/stats" prefetch={false}>나의 리포트 ↗</Link></small>
    </div>
  </details>;
}
