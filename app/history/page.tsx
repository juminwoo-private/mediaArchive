import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import ContinueWatching, { type WatchShelfItem } from "@/components/ContinueWatching";
import { WatchLaterPreference } from "@/components/WatchShelf";
import LoginRequired from "@/components/LoginRequired";
import styles from "@/components/WatchShelf.module.css";
import { getSessionUser } from "@/lib/api-auth";
import { archiveDay } from "@/lib/home-feed";
import { getUserMediaState, recentWatchWhere } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { getVisibleWatchLaterIds, getWatchLaterAutoRemove } from "@/lib/watch-shelf";
import type { SearchParamsRecord } from "@/lib/media-filter";

export const metadata: Metadata = { title: "나의 시청" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;
const DAY_MS = 24 * 3_600_000;
const shelfSelect = {
  id: true, title: true, memo: true, type: true, thumbnailPath: true, durationSec: true,
  person: { select: { name: true } },
} as const;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const [user, query] = await Promise.all([getSessionUser(), searchParams]);
  if (!user) return <LoginRequired description="시청 기록과 나중에 볼 목록을 보려면 로그인해 주세요." />;

  const later = query.tab === "later";
  const requestedDay = typeof query.date === "string" ? query.date : "";
  const midnight = /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) ? new Date(`${requestedDay}T00:00:00+09:00`) : null;
  const start = !later && midnight && Number.isFinite(midnight.valueOf()) && archiveDay(midnight) === requestedDay ? midnight : null;
  const requestedPage = typeof query.page === "string" ? Number(query.page) : 1;
  const visible = visibleMediaWhere(user);
  const historyWhere = {
    userId: user.id,
    media: visible,
    ...recentWatchWhere,
    ...(start && { updatedAt: { gte: start, lt: new Date(start.valueOf() + DAY_MS) } }),
  };
  const [savedIds, autoRemove, historyCount] = await Promise.all([
    later ? getVisibleWatchLaterIds(user) : [],
    later ? getWatchLaterAutoRemove(user.id) : false,
    later ? 0 : prisma.watchProgress.count({ where: historyWhere }),
  ]);
  const pages = Math.max(1, Math.ceil((later ? savedIds.length : historyCount) / PAGE_SIZE));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(pages, Math.max(1, requestedPage)) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  let items: WatchShelfItem[];
  if (later) {
    const ids = savedIds.slice(offset, offset + PAGE_SIZE);
    const rows = ids.length ? await prisma.media.findMany({ where: { id: { in: ids }, AND: visible }, select: shelfSelect }) : [];
    const byId = new Map(rows.map(row => [row.id, row]));
    items = ids.flatMap(id => {
      const row = byId.get(id);
      return row ? [{ ...row, watchLater: true }] : [];
    });
  } else {
    const rows = await prisma.watchProgress.findMany({
      where: historyWhere,
      orderBy: [{ updatedAt: "desc" }, { mediaId: "asc" }],
      skip: offset,
      take: PAGE_SIZE,
      select: { updatedAt: true, media: { select: shelfSelect } },
    });
    const state = await getUserMediaState(user.id, { mediaIds: rows.map(row => row.media.id), skipProgress: true, includeWatchLater: true });
    items = rows.map(({ media, updatedAt }) => ({
      ...media,
      watchDate: archiveDay(updatedAt),
      ...(media.type === "VIDEO" && { watchLater: state.watchLater.has(media.id) }),
    }));
  }
  const hrefForPage = (number: number) => {
    const params = new URLSearchParams({ page: String(number) });
    if (later) params.set("tab", "later");
    if (start) params.set("date", requestedDay);
    return `/history?${params}`;
  };

  return (
    <div className="library-page">
      <header className="page-header">
        <h1 className="page-title">나의 시청</h1>
        <Link className="btn btn-secondary btn-sm" href="/#continue-watching">홈으로</Link>
      </header>
      <div className={styles.historyFilters}>
        <nav className={styles.tabs} aria-label="나의 시청 목록">
          <Link href="/history" aria-current={later ? undefined : "page"}>시청 기록</Link>
          <Link href="/history?tab=later" aria-current={later ? "page" : undefined}>나중에 볼</Link>
        </nav>
        {later && <WatchLaterPreference initialEnabled={autoRemove} />}
      </div>
      {!later && (
        <Form action="/history" className={styles.historyFilters}>
          <label htmlFor="watched-date">시청 날짜</label>
          <input className="input" id="watched-date" type="date" name="date" key={requestedDay}
            defaultValue={start ? requestedDay : ""} max={archiveDay(new Date())} />
          <button type="submit" className="btn btn-secondary btn-sm">보기</button>
          {start && <Link className="btn btn-ghost btn-sm" href="/history">모든 날짜</Link>}
        </Form>
      )}
      <ContinueWatching items={items} mode={later ? "later" : "recent"} grid returnTo={hrefForPage(page)} />
      {pages > 1 && <nav className={styles.pager} aria-label="목록 페이지">
        {page > 1 && <Link className="btn btn-secondary btn-sm" href={hrefForPage(page - 1)}>이전</Link>}
        <span>{page} / {pages}</span>
        {page < pages && <Link className="btn btn-secondary btn-sm" href={hrefForPage(page + 1)}>다음</Link>}
      </nav>}
    </div>
  );
}
