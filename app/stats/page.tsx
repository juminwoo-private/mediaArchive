import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import Icon from "@/components/Icon";
import PersonThumbnail from "@/components/PersonThumbnail";
import LoginRequired from "@/components/LoginRequired";
import StatsDisclosure from "@/components/StatsDisclosure";
import WatchHeatmap from "@/components/WatchHeatmap";
import StatsRecapExporter from "@/components/StatsRecapExporter";
import StageCollectionReportExporter from "@/components/StageCollectionReportExporter";
import FavoriteFourCard from "@/components/FavoriteFourCard";
import styles from "@/components/StatsRecap.module.css";
import { formatDuration } from "@/lib/format-media";
import { koreanDay } from "@/lib/person-collection-shared";
import { stagePersonFilter } from "@/lib/stage-guide-store";
import { aggregateRecap, dateKey } from "@/lib/stats-recap";
import { ensureActivitySchema, getShortsWeek, getVisitStreak } from "@/lib/user-activity";

export const metadata: Metadata = { title: "나의 리포트" };
export const dynamic = "force-dynamic";

const TOP_PERSONS = 3;

interface PersonRank {
  id: string;
  name: string;
  count: number;
  photo: string | null;
  thumbnail: string | null;
}

export default async function StatsPage({ searchParams }: {
  searchParams: Promise<{ detail?: "day" | "month" | "week" | "artist" | "shorts"; artist?: string; date?: string; page?: string; reportArtist?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="나의 시청 리포트를 보려면 먼저 로그인해 주세요." />;

  const now = new Date();
  const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const visible = visibleMediaWhere(user);
  await ensureActivitySchema();

  const [progress, shorts, streak] = await Promise.all([
    prisma.watchProgress.findMany({
      where: { userId: user.id, media: visible },
      orderBy: [{ updatedAt: "desc" }, { mediaId: "asc" }],
      include: { media: { select: { id: true, isHidden: true, thumbnailPath: true, person: { select: { id: true, name: true, profileImage: true } } } } },
    }),
    getShortsWeek(user.id, visible, now),
    getVisitStreak(user.id),
  ]);

  const month = progress.filter(p => p.updatedAt >= monthStart && p.updatedAt <= now);
  const week = progress.filter(p => p.updatedAt >= weekAgo && p.updatedAt <= now);
  const minutes = (rows: typeof progress) => Math.round(rows.reduce((sum, p) => sum + (p.completed ? p.duration : p.position), 0) / 60);
  const completedCount = progress.filter(p => p.completed).length;
  const recap = aggregateRecap(progress, now, streak);

  function rankPeople(rows: typeof progress) {
    const ranks = new Map<string, PersonRank>();
    for (const p of rows) {
      const person = p.media.person;
      if (!person) continue;
      const rank = ranks.get(person.id) ?? { id: person.id, name: person.name, count: 0, photo: personImageSrc(person), thumbnail: null };
      rank.thumbnail ??= getThumbnailSrc(p.media.id, p.media.thumbnailPath);
      rank.count++;
      ranks.set(person.id, rank);
    }
    return [...ranks.values()].sort((a, b) => b.count - a.count).slice(0, TOP_PERSONS);
  }
  const topPersons = rankPeople(month);
  const query = await searchParams;
  const artist = topPersons.find(p => p.id === query.artist);
  const day = typeof query.date === "string" && Object.hasOwn(recap.dailyCounts, query.date) ? query.date : "";
  const titles = { month: "이번 달 시청", week: "최근 7일 시청", shorts: "최근 7일 쇼츠",
    day: day && day + " 시청", artist: artist ? artist.name + " · 이번 달" : "" };
  const detail = query.detail;
  if (typeof detail === "string" && Object.hasOwn(titles, detail) && titles[detail]) {
    const selected = detail === "week" ? week : detail === "day" ? progress.filter(p => dateKey(p.updatedAt) === day && p.updatedAt <= now)
      : detail === "artist" ? month.filter(p => p.media.person?.id === artist?.id) : month;
    const byShort = new Map<string, { day: string; seconds: number }>();
    for (const r of shorts.rows) {
      const item = byShort.get(r.mediaId) ?? { day: r.day, seconds: 0 };
      item.seconds += r.sec;
      byShort.set(r.mediaId, item);
    }
    const total = detail === "shorts" ? byShort.size : selected.length;
    const pages = Math.max(1, Math.ceil(total / 12));
    const page = Math.max(1, Math.min(pages, Math.floor(Number(query.page)) || 1));
    const offset = 12 * (page - 1);
    const ids = detail === "shorts" ? [...byShort.keys()].slice(offset, offset + 12) : selected.slice(offset, offset + 12).map(p => p.media.id);
    const films = await prisma.media.findMany({
      where: { AND: [visible, { id: { in: ids } }] },
      select: { id: true, title: true, thumbnailPath: true },
    });
    const path = (n: number) => "/stats?" + new URLSearchParams({ detail, page: String(n),
      ...(detail === "day" ? { date: day } : {}), ...(detail === "artist" && artist ? { artist: artist.id } : {}) });
    return <div className={styles.report}>
      <Link href="/stats" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={16} />나의 리포트</Link>
      <h1 className="page-title">{titles[detail]} · {total}편</h1>
      {artist && detail === "artist" && <Link className={styles.more} href={`/persons/${encodeURIComponent(artist.id)}`}>인물 허브에서 전체 영상 보기 →</Link>}
      <div className={styles.panel}>
        {ids.map((id, i) => {
          const media = films.find(item => item.id === id);
          if (!media) return null;
          const short = detail === "shorts" ? byShort.get(id) : null;
          const p = selected[offset + i];
          return <Link key={id} prefetch={false} className={styles.film} href={`/play/${encodeURIComponent(id)}?return=${encodeURIComponent(path(page))}`}>
            <PersonThumbnail person={{ name: media.title, photo: null, thumbnail: getThumbnailSrc(id, media.thumbnailPath) }} className={styles.thumb} />
            <span><strong>{media.title}</strong><small>{short ? `${short.day} · 총 ${formatDuration(short.seconds)} 시청` :
              `${dateKey(p.updatedAt)} · ${p.completed ? "시청 완료" : formatDuration(p.position) + " 지점"}`}</small></span>
            <Icon name="play" size={16} />
          </Link>;
        })}
        {!total && <p className={styles.empty}>이 기간에 시청한 영상이 없어요. <Link href={detail === "shorts" ? "/shorts" : "/library"}>영상 찾기 →</Link></p>}
      </div>
      {pages > 1 && <nav className={styles.pager} aria-label="시청 영상 페이지">
        {page > 1 && <Link className="btn btn-secondary" href={path(page-1)}>이전</Link>}
        {page} / {pages}
        {page < pages && <Link className="btn btn-secondary" href={path(page+1)}>다음</Link>}
      </nav>}
    </div>;
  }

  const [favoriteCount, playlistCount, favRows, fallbackMedia, stagePeople] = await Promise.all([
    prisma.favorite.count({ where: { userId: user.id, media: visible } }),
    prisma.playlist.count({ where: { userId: user.id } }),
    prisma.favorite.findMany({
      where: { userId: user.id, media: visible },
      orderBy: { createdAt: "desc" },
      take: 24,
      select: { media: { select: { id: true, title: true, thumbnailPath: true, person: { select: { name: true } } } } },
    }),
    prisma.media.findMany({
      where: { AND: [visible, { type: "VIDEO" }] },
      orderBy: { viewCount: "desc" },
      take: 24,
      select: { id: true, title: true, thumbnailPath: true, person: { select: { name: true } } },
    }),
    typeof prisma.person?.findMany === "function"
      ? prisma.person.findMany({
          where: stagePersonFilter,
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);
  const fav4Candidates = [...new Map(
    [...favRows.map(f => f.media), ...fallbackMedia].map(m => [
      m.id,
      { id: m.id, title: m.title, thumbnailPath: m.thumbnailPath, personName: m.person?.name ?? null },
    ]),
  ).values()].slice(0, 36);

  // Recompute the entire export from non-hidden items, including rankings and artwork.
  const shareProgress = progress.some(p => p.media.isHidden) ? progress.filter(p => !p.media.isHidden) : progress;
  const shareMonth = month.filter(p => !p.media.isHidden);
  const shareTop = rankPeople(shareMonth);
  const lead = shareTop[0];
  const covers = [...new Set([lead?.photo, ...shareMonth
    .filter(p => !lead || p.media.person?.id === lead.id)
    .map(p => getThumbnailSrc(p.media.id, p.media.thumbnailPath))]
    .filter((url): url is string => !!url && url.startsWith("/")))].slice(0, 6);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - streak + 1);
  const stats = [
    ["month", "이번 달", month.length, minutes(month)],
    ["week", "최근 7일", week.length, minutes(week)],
    ["shorts", "쇼츠 7일", shorts.count, shorts.minutes],
  ] as const;

  return (
    <div className={`stats-page ${styles.report}`}>
      <header className={styles.head}>
        <h1 className="page-title">나의 리포트</h1>
        <span>{recap.month.replace("-", ". ")}</span>
      </header>
      <section className={styles.panel} aria-label="시청 요약">
        <div className={styles.summary}>
          {stats.map(([key, label, value, time]) => <Link href={`/stats?detail=${key}`} key={key} prefetch={false}>
            <span>{label}<Icon name="chevronRight" size={12} /></span>
            <strong>{value.toLocaleString()}<small>편</small></strong>
            <small>{!value ? "기록 없음" : !time ? "1분 미만" : `약 ${time.toLocaleString()}분`}</small>
          </Link>)}
        </div>
        <StatsDisclosure className={styles.totals}>
          <summary><span>연속 방문 <b>{streak}일</b></span><span>다 본 영상 <b>{completedCount}편</b></span><Icon name="chevronDown" size={15} /></summary>
          <p>{dateKey(start)}부터 오늘까지 연속 방문 · 누적 시청 {progress.length}편</p>
          {recap.peakPeriod && <p>이번 달에는 {recap.activeDays}일 동안 주로 {recap.peakPeriod}에 시청했어요. {recap.badges.join(" · ")}</p>}
          <div className={styles.quick}>
            <Link href="/history">시청 기록</Link><Link href="/library?watched=watched">다 본 영상 {completedCount}</Link>
            <Link href="/library?fav=1">즐겨찾기 {favoriteCount}</Link><Link href="/playlists">재생목록 {playlistCount}</Link>
          </div>
        </StatsDisclosure>
      </section>
      {topPersons.length > 0 && <section className={styles.panel} aria-label="이번 달 최애 순위">
        <div className={styles.head}><h2>이번 달 최애</h2><small>인물별 시청 영상</small></div>
        {topPersons.map((person,i) => <Link className={styles.artist} key={person.id} prefetch={false} href={`/stats?detail=artist&artist=${encodeURIComponent(person.id)}`}>
          <b>{i+1}</b><PersonThumbnail person={person} className={styles.avatar} />
          <strong>{person.name}</strong><span>{person.count}편</span><Icon name="chevronRight" size={14} />
        </Link>)}
      </section>}
      <StatsRecapExporter data={{ ...(shareProgress === progress ? recap : aggregateRecap(shareProgress, now, streak)), username: user.username, streak, covers, hiddenExcluded: shareMonth.length !== month.length,
        monthlyMinutes: minutes(shareMonth), topPersons: shareTop.map(({ name, count }) => ({ name, count })) }} />
      {stagePeople.length > 0 && (() => {
        const reportArtistId =
          query.reportArtist && stagePeople.some(p => p.id === query.reportArtist)
            ? query.reportArtist
            : shareTop[0]?.id ?? stagePeople[0]?.id;
        return (
          <StageCollectionReportExporter
            key={reportArtistId}
            people={stagePeople}
            initialPersonId={reportArtistId}
            today={koreanDay(now.getTime())}
          />
        );
      })()}
      <StatsDisclosure className={styles.fold}>
        <summary>날짜별 시청 기록 · 5주 <Icon name="chevronDown" size={16} /></summary>
        <WatchHeatmap dailyCounts={recap.dailyCounts} />
      </StatsDisclosure>
      <StatsDisclosure className={styles.fold}>
        <summary>최애 네컷 만들기 <Icon name="chevronDown" size={16} /></summary>
        <FavoriteFourCard userId={user.id} username={user.username} candidates={fav4Candidates} />
      </StatsDisclosure>
      <StatsDisclosure className={styles.fold}>
        <summary>집계 기준 <Icon name="chevronDown" size={16} /></summary>
        <p>영상별 마지막 재생 기록을 서버 날짜 기준으로 집계합니다. 같은 영상을 다시 보면 마지막 날짜로 이동합니다. 시간은 마지막 위치(완료 시 전체 길이)로 추정하며 쇼츠는 별도 합산합니다. 시간대는 0시부터 6시간 간격입니다. 랩드에서는 숨김 영상을 제외합니다.</p>
      </StatsDisclosure>
    </div>
  );
}
