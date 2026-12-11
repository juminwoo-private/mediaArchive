import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import Icon from "@/components/Icon";
import PersonThumbnail from "@/components/PersonThumbnail";
import LoginRequired from "@/components/LoginRequired";
import WatchHeatmap from "@/components/WatchHeatmap";
import StatsRecapExporter from "@/components/StatsRecapExporter";
import FavoriteFourCard from "@/components/FavoriteFourCard";
import { aggregateRecap } from "@/lib/stats-recap";
import { ensureActivitySchema, getShortsWeek, getVisitStreak } from "@/lib/user-activity";

export const metadata: Metadata = { title: "나의 리포트" };
export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOP_PERSONS = 3;

interface PersonRank {
  name: string;
  count: number;
  photo: string | null;
  thumbnail: string | null;
}

export default async function StatsPage() {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="나의 시청 리포트를 보려면 먼저 로그인해 주세요." />;

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const visible = visibleMediaWhere(user);
  await ensureActivitySchema();

  const [progress, favoriteCount, playlistCount, streak, shorts, favRows, fallbackMedia] = await Promise.all([
    prisma.watchProgress.findMany({
      where: { userId: user.id, media: visible },
      orderBy: { updatedAt: "desc" },
      include: { media: { select: { id: true, thumbnailPath: true, person: { select: { id: true, name: true, profileImage: true } } } } },
    }),
    prisma.favorite.count({ where: { userId: user.id, media: visible } }),
    prisma.playlist.count({ where: { userId: user.id } }),
    getVisitStreak(user.id),
    getShortsWeek(user.id, visible),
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
  ]);
  const fav4Candidates = [...new Map(
    [...favRows.map(f => f.media), ...fallbackMedia].map(m => [
      m.id,
      { id: m.id, title: m.title, thumbnailPath: m.thumbnailPath, personName: m.person?.name ?? null },
    ]),
  ).values()].slice(0, 36);

  // 시청 시간은 따로 기록하지 않으므로 "마지막 재생 위치(다 봤으면 길이)"로 어림한다
  const week = progress.filter(p => p.updatedAt >= weekAgo);
  const weekMinutes = Math.round(week.reduce((sum, p) => sum + (p.completed ? p.duration : p.position), 0) / 60);
  const completedCount = progress.filter(p => p.completed).length;
  const recap = aggregateRecap(progress, now, streak);

  // 이번 달 가장 많이 본 인물 (최근 본 순으로 돌기 때문에 표지는 가장 최근 본 영상)
  const ranks = new Map<string, PersonRank>();
  for (const p of progress) {
    const person = p.media.person;
    if (!person || p.updatedAt < monthStart) continue;
    const rank = ranks.get(person.id) ?? { name: person.name, count: 0, photo: personImageSrc(person), thumbnail: null };
    rank.thumbnail ??= getThumbnailSrc(p.media.id, p.media.thumbnailPath);
    rank.count++;
    ranks.set(person.id, rank);
  }
  const topPersons = [...ranks.values()].sort((a, b) => b.count - a.count).slice(0, TOP_PERSONS);

  return (
    <div className="stats-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">나의 리포트</h1>
          <p className="page-subtitle">{user.username}님의 {now.getMonth() + 1}월 시청 기록</p>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stats-card is-highlight">
          <span className="stats-label"><Icon name="clock" size={15} />이번 주</span>
          <strong className="stats-value">{week.length}<small>편</small></strong>
          <span className="stats-sub">약 {weekMinutes.toLocaleString()}분 시청</span>
        </div>
        <div className="stats-card is-streak">
          <span className="stats-label"><Icon name="flame" size={15} />연속 방문</span>
          <strong className="stats-value">{streak}<small>일</small></strong>
          <span className="stats-sub">{streak >= 7 ? "일주일 넘게 매일 왔어요!" : "내일도 들러서 기록을 이어가요"}</span>
        </div>
        <div className="stats-card">
          <span className="stats-label"><Icon name="smartphone" size={15} />쇼츠 이번 주</span>
          <strong className="stats-value">{shorts.count}<small>편</small></strong>
          <span className="stats-sub">
            {shorts.minutes > 0 ? `약 ${shorts.minutes.toLocaleString()}분 넘겨 봄` : shorts.count > 0 ? "1분 미만 넘겨 봄" : "아직 기록이 없어요"}
          </span>
        </div>
        <div className="stats-card">
          <span className="stats-label"><Icon name="checkCircle" size={15} />끝까지 본 영상</span>
          <strong className="stats-value">{completedCount}<small>편</small></strong>
          <span className="stats-sub">지금까지 본 영상 {progress.length}편</span>
        </div>
        <div className="stats-card">
          <span className="stats-label"><Icon name="heart" size={15} />모아 둔 영상</span>
          <strong className="stats-value">{favoriteCount}<small>개</small></strong>
          <span className="stats-sub">재생목록 {playlistCount}개</span>
        </div>
      </div>

      <StatsRecapExporter data={{ ...recap, username: user.username, streak, topPersons: topPersons.map(({ name, count }) => ({ name, count })) }} />
      <FavoriteFourCard userId={user.id} username={user.username} candidates={fav4Candidates} />
      <WatchHeatmap dailyCounts={recap.dailyCounts} />

      <section className="card stats-top" aria-labelledby="stats-top-title">
        <h2 className="section-title" id="stats-top-title">
          <Icon name="sparkles" size={18} />
          이번 달 최애 TOP {TOP_PERSONS}
        </h2>
        {topPersons.length === 0 ? (
          <p className="stats-empty">이번 달에 본 영상이 아직 없어요. <Link href="/shorts">쇼츠</Link>로 가볍게 시작해 보세요.</p>
        ) : (
          <ol className="stats-rank-list">
            {topPersons.map((person, index) => (
              <li key={person.name}>
                <Link href={`/?person=${encodeURIComponent(person.name)}`} className="stats-rank">
                  <span className="stats-rank-no">{index + 1}</span>
                  <PersonThumbnail person={person} className="stats-rank-avatar" />
                  <span className="stats-rank-name">{person.name}</span>
                  <span className="stats-rank-count">{person.count}편</span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      <p className="stats-note">시청 편수와 잔디는 영상별 마지막 재생 기록을 서버 날짜 기준으로 집계하며, 같은 영상을 다시 보면 마지막 시청 날짜로 이동합니다. 시간대는 이번 달 마지막 재생 시각을 6시간씩 나눠 집계합니다(새벽 0–6시, 오전 6–12시, 오후 12–18시, 심야 18–24시). 시청 시간은 마지막 재생 위치를 기준으로 어림한 값입니다. 연속 방문과 쇼츠 기록은 이 계정으로 접속한 모든 기기를 합친 값입니다.</p>
    </div>
  );
}
