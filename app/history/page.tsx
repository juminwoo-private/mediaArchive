import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import ContinueWatching, { type WatchShelfItem } from "@/components/ContinueWatching";
import { WatchLaterPreference } from "@/components/WatchShelf";
import LoginRequired from "@/components/LoginRequired";
import SceneBookmarkGallery from "@/components/SceneBookmarkGallery";
import styles from "@/components/WatchShelf.module.css";
import { getSessionUser, type SessionUser } from "@/lib/api-auth";
import { archiveDay } from "@/lib/home-feed";
import { getUserMediaState, recentWatchWhere } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { getVisibleWatchLaterIds, getWatchLaterAutoRemove } from "@/lib/watch-shelf";
import type { SearchParamsRecord } from "@/lib/media-filter";
import { getPreviewInfo } from "@/lib/media-preview";
import { getThumbnailSrc } from "@/lib/media-url";
import { getExternalPlaybackInfo } from "@/lib/external-media";
import { sceneBookmarkApi, sceneBookmarkPage } from "@/lib/scene-bookmark-data";
import { listSceneBookmarks } from "@/lib/scene-bookmarks";

export const metadata: Metadata = { title: "나의 시청" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;
const DAY_MS = 24 * 3_600_000;
const shelfSelect = {
  id: true, title: true, memo: true, type: true, thumbnailPath: true, durationSec: true,
  person: { select: { name: true } },
} as const;

function HistoryHeader({ tab, children }: { tab: "recent" | "later" | "scenes"; children?: React.ReactNode }) {
  return <>
    <header className="page-header">
      <h1 className="page-title">나의 시청</h1>
      <Link className="btn btn-secondary btn-sm" href="/#continue-watching">홈으로</Link>
    </header>
    <div className={styles.historyFilters}>
      <nav className={styles.tabs} aria-label="나의 시청 목록">
        <Link href="/history" aria-current={tab === "recent" ? "page" : undefined}>시청 기록</Link>
        <Link href="/history?tab=later" aria-current={tab === "later" ? "page" : undefined}>나중에 볼</Link>
        <Link href={sceneBookmarkPage} aria-current={tab === "scenes" ? "page" : undefined}>좋아하는 장면</Link>
      </nav>
      {children}
    </div>
  </>;
}

async function SavedScenes({ user, query }: { user: SessionUser; query: SearchParamsRecord }) {
  if (user.secretMode) return <div className="library-page">
    <HistoryHeader tab="scenes" />
    <p className={styles.empty}>시크릿 모드에서는 저장한 장면을 표시하지 않습니다.</p>
  </div>;
  const bookmarks = await listSceneBookmarks(user);
  const people = new Map(bookmarks.flatMap(({ media }) => media.person ? [[media.person.id, media.person.name] as const] : []));
  const personId = typeof query.person === "string" && people.has(query.person) ? query.person : "";
  const filtered = personId ? bookmarks.filter(({ media }) => media.person?.id === personId) : bookmarks;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const requested = typeof query.page === "string" ? Number(query.page) : 1;
  const page = Number.isSafeInteger(requested) ? Math.min(pages, Math.max(1, requested)) : 1;
  const hrefForPage = (number: number) => {
    const params = new URLSearchParams({ tab: "scenes" });
    if (personId) params.set("person", personId);
    if (number > 1) params.set("page", String(number));
    return `/history?${params}`;
  };
  const items = await Promise.all(filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(async ({ media, mediaId, timeSec }) => {
    const preview = media.filePath ? await getPreviewInfo(media) : null;
    const playback = getExternalPlaybackInfo(media.sourceUrl);
    const cover = getThumbnailSrc(mediaId, media.thumbnailPath);
    const youtube = playback?.kind === "youtube" ? `https://i.ytimg.com/vi/${playback.videoId}/hqdefault.jpg` : null;
    const frame = media.filePath && !preview
      ? `${sceneBookmarkApi}/frame?${new URLSearchParams({ accountId: user.id, mediaId, t: String(timeSec) })}` : null;
    return {
      mediaId, timeSec, title: media.title, person: media.person?.name ?? null, preview,
      images: [frame, youtube, cover].filter((image): image is string => Boolean(image)),
    };
  }));
  return <div className="library-page">
    <HistoryHeader tab="scenes" />
    {people.size > 0 && <Form action="/history" className={styles.historyFilters}>
      <input type="hidden" name="tab" value="scenes" />
      <label htmlFor="scene-person">인물</label>
      <select className="input" id="scene-person" name="person" key={personId} defaultValue={personId}>
        <option value="">모든 인물</option>
        {[...people].sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <button type="submit" className="btn btn-secondary btn-sm">보기</button>
    </Form>}
    <SceneBookmarkGallery key={user.id} accountId={user.id} items={items} returnTo={hrefForPage(page)} />
    {pages > 1 && <nav className={styles.pager} aria-label="장면 목록 페이지">
      {page > 1 && <Link className="btn btn-secondary btn-sm" href={hrefForPage(page - 1)}>이전</Link>}
      <span>{page} / {pages}</span>
      {page < pages && <Link className="btn btn-secondary btn-sm" href={hrefForPage(page + 1)}>다음</Link>}
    </nav>}
  </div>;
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const [user, query] = await Promise.all([getSessionUser(), searchParams]);
  if (!user) return <LoginRequired description="시청 기록과 저장한 영상·장면을 보려면 로그인해 주세요." />;
  if (query.tab === "scenes") return <SavedScenes user={user} query={query} />;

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
      <HistoryHeader tab={later ? "later" : "recent"}>
        {later && <WatchLaterPreference initialEnabled={autoRemove} />}
      </HistoryHeader>
      {!later && (
        <Form action="/history" className={styles.historyFilters}>
          <label htmlFor="watched-date">시청 날짜</label>
          <input className="input-field" id="watched-date" type="date" name="date" key={requestedDay}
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
