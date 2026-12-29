"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import { EMPTY_FILTER, toLibraryQuery } from "@/lib/media-filter";
import { useNewSince } from "@/lib/use-new-since";
import { afterFirstPaint } from "@/lib/after-first-paint";
import type { VisitSummaryResult } from "@/lib/visit-summary";
import styles from "./HomeArchive.module.css";

const DISMISSED_KEY = "media-visit-summary-dismissed";
const dismissedVisits = new Map<string, number>();

function wasDismissed(owner: string, since: number) {
  if (dismissedVisits.get(owner) === since) return true;
  try {
    return sessionStorage.getItem(DISMISSED_KEY + ":" + owner) === String(since);
  } catch {
    return false;
  }
}

export default function VisitSummary({ owner, secretMode }: { owner: string; secretMode: boolean }) {
  const since = useNewSince(owner);
  if (since === null) return null;
  return <VisitSummaryContent key={JSON.stringify([owner, since, secretMode])} owner={owner} since={since} />;
}

function VisitSummaryContent({ owner, since }: { owner: string; since: number }) {
  const [dismissed, setDismissed] = useState(() => wasDismissed(owner, since));
  const [result, setResult] = useState<VisitSummaryResult>();

  useEffect(() => {
    if (dismissed) return;
    const controller = new AbortController();
    const pending = afterFirstPaint(() => {
      fetch(`/api/visit/summary?since=${since}`, { signal: controller.signal })
        .then(response => response.ok ? response.json() : null)
        .then(data => { if (data && !controller.signal.aborted) setResult(data); })
        .catch(() => {});
    }, 80);
    return () => { pending.cancel(); controller.abort(); };
  }, [dismissed, since]);

  if (dismissed || !result?.total) return null;
  const href = (artistId?: string) => "/library" + toLibraryQuery({
    ...EMPTY_FILTER, visitVideos: { since, until: result.until, artistId },
  });
  function dismiss() {
    setDismissed(true);
    dismissedVisits.set(owner, since);
    try { sessionStorage.setItem(DISMISSED_KEY + ":" + owner, String(since)); } catch {}
  }

  return <aside className={styles.visitSummary} aria-label="지난 방문 이후 새 영상">
    <Link className={styles.visitSummaryTotal} href={href()} prefetch={false}>
      지난 방문 이후 새 영상 {result.total.toLocaleString("ko-KR")}개
      <Icon name="chevronRight" size={15} />
    </Link>
    {result.artists.length > 0 && <ul className={styles.visitSummaryArtists} aria-label="관심 아티스트">
      {result.artists.map(artist => <li key={artist.id}>
        <Link href={href(artist.id)} prefetch={false}>
          {artist.name} {artist.count.toLocaleString("ko-KR")}개
        </Link>
      </li>)}
    </ul>}
    <button type="button" className={styles.visitSummaryDismiss} onClick={dismiss} aria-label="새 영상 요약 닫기" title="새 영상 요약 닫기">
      <Icon name="x" size={16} />
    </button>
  </aside>;
}
