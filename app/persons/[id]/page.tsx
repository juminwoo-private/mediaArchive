import type { Metadata } from "next";
import { cache, Suspense } from "react";
import Link from "next/link";
import { PersonHero } from "@/components/ArtTone";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { EMPTY_FILTER, toLibraryQuery } from "@/lib/media-filter";
import { getThumbnailSrc } from "@/lib/media-url";
import { toLibraryItem } from "@/lib/library-query";
import Icon from "@/components/Icon";
import PersonAvatar from "@/components/PersonAvatar";
import PersonPhotoEditor from "@/components/PersonPhotoEditor";
import PersonProfile from "@/components/PersonProfile";
import ArtistAlbums from "@/components/ArtistAlbums";
import PersonRandomButton from "@/components/PersonRandomButton";
import { featuredMusic } from "@/lib/featured-caption";
import { getPersonProfile } from "@/lib/person-profile";
import { isFollowingArtist } from "@/lib/artist-follow";
import { detectAnniversaries } from "@/lib/anniversary";
import ArtistFollowButton from "@/components/ArtistFollowButton";
import AnniversaryBanner from "@/components/AnniversaryBanner";
import PersonMediaShowcase from "@/components/PersonMediaShowcase";
import { ensureMarkerSchema } from "@/lib/media-markers";
import { readChartData } from "@/lib/music-charts";
import { chartPersonMatches, personChartHref } from "@/lib/music-chart-person";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { lookbookMediaWhere } from "@/lib/lookbook-filter";
import { listVisiblePersonPhotos } from "@/lib/person-photos";
import { naverConfigured } from "@/lib/outfit-search";
import styles from "./PersonNavigation.module.css";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const getPerson = cache((id: string) => prisma.person.findUnique({ where: { id } }).catch(() => null));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const person = await getPerson((await params).id);
  return { title: person?.name ?? "인물을 찾을 수 없음" };
}

/** 인물 페이지: 프로필 사진·영상 수·조회수와 그 인물의 영상 전체 (최근 추가순) */
export default async function PersonPage({ params, searchParams }: PageProps) {
  const [{ id }, query, user] = await Promise.all([params, searchParams, getSessionUser(), ensureMarkerSchema()]);
  const person = await getPerson(id);
  if (!person) notFound();

  const [media, profile, following, peerCounts, personPhotos] = await Promise.all([
    prisma.media.findMany({
      where: { personId: id, AND: visibleMediaWhere(user) },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        type: true,
        filePath: true,
        thumbnailPath: true,
        createdAt: true,
        recordedAt: true,
        viewCount: true,
        durationSec: true,
        fileSize: true,
        width: true,
        height: true,
        userId: true,
        isHidden: true,
        memo: true,
        person: { select: { id: true, name: true, profileImage: true } },
        tags: { select: { tagId: true, tag: { select: { name: true } } } },
        markers: { where: { kind: "chapter" }, orderBy: { startSec: "asc" }, select: { id: true, label: true, startSec: true } },
        _count: { select: { comments: true } },
      },
    }),
    getPersonProfile(id),
    user ? isFollowingArtist(user.id, id) : Promise.resolve(null),
    prisma.media.groupBy({
      by: ["personId"],
      where: { personId: { not: null, notIn: [id] }, AND: visibleMediaWhere(user) },
      _count: { _all: true },
      orderBy: { _count: { personId: "desc" } },
      take: 24,
    }),
    listVisiblePersonPhotos(user, id),
  ]);
  if (media.length === 0 && !isAdmin(user) && !user?.secretMode) {
    const anyHiddenOrDeleted = await prisma.media.count({ where: { personId: id } });
    if (anyHiddenOrDeleted > 0) notFound();
  }
  const peerCountMap = new Map(
    peerCounts
      .filter((row): row is typeof row & { personId: string } => Boolean(row.personId))
      .map(row => [row.personId, row._count._all]),
  );
  const topPeerIds = [...peerCountMap.keys()];
  const [userState, rawPeers, chartHref, lookbook] = await Promise.all([
    getUserMediaState(user?.id ?? null, { mediaIds: media.map(m => m.id), includeWatchLater: true }),
    topPeerIds.length
      ? prisma.person.findMany({
          where: { id: { in: topPeerIds } },
          select: {
            id: true,
            name: true,
            profileImage: true,
            medias: {
              where: visibleMediaWhere(user),
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { id: true, thumbnailPath: true },
            },
          },
        })
      : Promise.resolve([]),
    user && media.length
      ? readChartData().then(async data => personChartHref(data, await chartPersonMatches(data, user), id))
      : null,
    media.some(item => item.type === "VIDEO")
      ? ensureOutfitSchema().then(() => prisma.mediaOutfit.findFirst({
          where: { media: lookbookMediaWhere(user, id) },
          select: { id: true },
        }))
      : null,
  ]);
  const otherPersons = rawPeers
    .map(peer => ({ ...peer, _count: { medias: peerCountMap.get(peer.id) ?? 0 } }))
    .sort((a, b) => b._count.medias - a._count.medias || a.name.localeCompare(b.name, "ko"))
    .slice(0, 16);
  const albumMedia = media.map(m => ({ id: m.id, type: m.type, title: m.title, memo: m.memo, chapters: m.markers }));
  const items = media.map(toLibraryItem).map(m => ({
    id: m.id,
    title: m.title,
    memo: m.memo,
    type: m.type,
    isExternal: m.isExternal,
    isNas: m.isNas,
    thumbnailPath: m.thumbnailPath,
    createdAt: m.createdAt,
    recordedAt: m.recordedAt,
    viewCount: m.viewCount,
    durationSec: m.durationSec,
    fileSize: m.fileSize,
    width: m.width,
    height: m.height,
    userId: m.userId,
    isHidden: m.isHidden,
    person: m.person,
    tags: m.tags,
    _count: m._count,
    isFavorite: userState.favorites.has(m.id),
    ...(user && m.type === "VIDEO" && { watchLater: userState.watchLater.has(m.id) }),
    progress: progressRatio(userState.progress.get(m.id)),
    ...(user && { watchState: watchState(userState.progress.get(m.id)) }),
  }));

  // 재생 화면의 이전/다음이 이 인물 영상 순서를 따르도록 라이브러리 인물 필터 조건을 넘긴다
  const listQuery = toLibraryQuery({ ...EMPTY_FILTER, person: person.name });
  const views = items.reduce((sum, m) => sum + m.viewCount, 0);
  const favorites = items.filter(m => m.isFavorite).length;
  const latest = items[0];
  const cover = items.find(m => m.thumbnailPath);
  const videoCount = items.filter(m => m.type === "VIDEO" && !m.isExternal).length;
  const uniqueSongs = new Set(media.map(m => featuredMusic(m.title, m.memo).song?.trim()).filter(Boolean));
  const uniqueTags = new Set(media.flatMap(m => m.tags.map(t => t.tag.name)));
  const anniversaries = profile ? detectAnniversaries(profile.facts) : [];
  const showcaseItems = items.map(m => ({
    id: m.id,
    title: m.title,
    memo: m.memo ?? null,
    type: m.type,
    isExternal: m.isExternal,
    isNas: m.isNas,
    createdAt: new Date(m.createdAt).toISOString(),
    recordedAt: m.recordedAt ? new Date(m.recordedAt).toISOString() : null,
    thumbnailPath: m.thumbnailPath ?? null,
    durationSec: m.durationSec ?? null,
    viewCount: m.viewCount,
    width: m.width ?? null,
    height: m.height ?? null,
    userId: m.userId ?? null,
    isHidden: m.isHidden,
    isFavorite: m.isFavorite,
    watchLater: m.watchLater,
    progress: m.progress,
    watchState: m.watchState,
    person: m.person,
    tags: m.tags,
    _count: m._count,
  }));

  const chartLink = chartHref && (
    <Link href={chartHref} className="btn btn-ghost btn-sm" prefetch={false}>
      <Icon name="trophy" size={15} />
      <span className="hide-mobile">인기곡 연대기</span><span className="hide-desktop">인기곡</span>
    </Link>
  );
  const lookbookLink = lookbook && (
    <Link href={`/lookbook?${new URLSearchParams({ person: id })}`} className="btn btn-ghost btn-sm" prefetch={false}>
      <Icon name="image" size={15} />
      <span className="hide-mobile">무대 룩북</span><span className="hide-desktop">룩북</span>
    </Link>
  );
  const hasAnyVideo = items.some(m => m.type === "VIDEO");
  const stageLink = user && hasAnyVideo && (
    <Link href={`/discover/stages?${new URLSearchParams({ person: id })}`} className="btn btn-ghost btn-sm" prefetch={false}>
      <Icon name="calendar" size={15} />
      <span className="hide-mobile">무대 영상 도감</span><span className="hide-desktop">도감</span>
    </Link>
  );

  return (
    <div className="person-page">
      <Link href="/library" className="back-link">
        <Icon name="arrowLeft" size={16} />
        전체 보관함
      </Link>
      <AnniversaryBanner personName={person.name} matches={anniversaries} />
      <PersonHero>
        <PersonAvatar
          person={person}
          className="avatar person-hero-avatar"
          sizes="215px"
          fallbackSrc={cover ? getThumbnailSrc(cover.id, cover.thumbnailPath) : null}
        />
        <div className="person-hero-body">
          <h1 className="person-name">{person.name}</h1>
          <div className={`person-actions ${styles.actions}`}>
            {query.albums !== "1" && <ArtistFollowButton personId={id} following={following} returnTo={`/persons/${encodeURIComponent(id)}`} />}
            {latest && (
              <Link href={`/play/${latest.id}${listQuery}`} className="btn btn-primary btn-sm">
                <Icon name="play" size={15} />
                모두 재생
              </Link>
            )}
            <PersonRandomButton mediaIds={items.map(m => m.id)} listQuery={listQuery} />
            {videoCount > 0 && (
              <Link href={`/shorts?person=${person.id}`} className="btn btn-secondary btn-sm">
                <Icon name="smartphone" size={15} />
                <span className="hide-mobile">쇼츠로 보기</span><span className="hide-desktop">쇼츠</span>
              </Link>
            )}
            {latest && (
              <Link
                href={`/persons/${encodeURIComponent(id)}/mindmap`}
                className="btn btn-secondary btn-sm"
                title={`${person.name} 중심으로 곡과 태그별 영상 보기`}
                prefetch={false}
              >
                <Icon name="mindmap" size={15} />
                <span className="hide-mobile">마인드맵 보기</span><span className="hide-desktop">마인드맵</span>
              </Link>
            )}
            <Link href={`/library${listQuery}`} className="btn btn-ghost btn-sm">
              <Icon name="search" size={15} />
              <span className="hide-mobile">라이브러리에서 찾기</span><span className="hide-desktop">보관함</span>
            </Link>
            {[chartLink, lookbookLink, stageLink].filter(Boolean).length > 1 ? (
              <details className={styles.more}>
                <summary className="btn btn-ghost btn-sm" aria-label="인물 관련 페이지 더 보기" title="관련 페이지 더 보기">
                  <Icon name="moreHorizontal" size={18} />
                  <span className="hide-desktop">더 보기</span>
                </summary>
                <nav className={styles.links} aria-label="인물 관련 페이지">
                  {chartLink}
                  {lookbookLink}
                  {stageLink}
                </nav>
              </details>
            ) : chartLink || lookbookLink || stageLink}
          </div>
          <dl className="person-kpi-strip" aria-label="인물 통계">
            <div>
              <dt>영상</dt>
              <dd>{items.length.toLocaleString()}</dd>
            </div>
            <div>
              <dt>총 조회</dt>
              <dd>{views.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{uniqueSongs.size > 0 ? "대표 곡" : "태그"}</dt>
              <dd>{(uniqueSongs.size > 0 ? uniqueSongs.size : uniqueTags.size).toLocaleString()}</dd>
            </div>
            <div>
              <dt>{user ? "즐겨찾기" : "최근 추가"}</dt>
              <dd>{user ? favorites.toLocaleString() : (latest ? new Date(latest.createdAt).toLocaleDateString("ko-KR") : "—")}</dd>
            </div>
          </dl>
          {isAdmin(user) && <PersonPhotoEditor personId={person.id} hasPhoto={Boolean(person.profileImage)} />}
        </div>
      </PersonHero>

      {otherPersons.length > 0 && (
        <section className="person-peers" aria-label="다른 인물 바로 보기">
          <div className="person-peers-head">
            <h2 className="person-peers-title">다른 인물</h2>
            <span className="person-peers-note">{otherPersons.length}명</span>
          </div>
          <ul className="person-peers-list">
            {otherPersons.map(peer => {
              const fallbackThumb = peer.medias[0]?.thumbnailPath
                ? getThumbnailSrc(peer.medias[0].id, peer.medias[0].thumbnailPath)
                : null;
              return (
                <li key={peer.id}>
                  <Link href={`/persons/${encodeURIComponent(peer.id)}`} prefetch={false} className="person-peer-card">
                    <PersonAvatar person={peer} className="avatar person-peer-avatar" sizes="96px" fallbackSrc={fallbackThumb} />
                    <span className="person-peer-name">{peer.name}</span>
                    <span className="person-peer-count">영상 {peer._count.medias}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Suspense key={JSON.stringify([query.albums, query.q, query.artist, query.album, query.albumPage])}
        fallback={<section id="artist-albums" className="card card-body" role="status">앨범 정보를 불러오는 중…</section>}>
        <ArtistAlbums person={person} query={query} media={albumMedia} listQuery={listQuery} following={following} />
      </Suspense>

      <PersonProfile
        personId={person.id}
        personName={person.name}
        profile={profile && { ...profile, fetchedOn: profile.fetchedAt?.toLocaleDateString("ko-KR") ?? null }}
        canEdit={isAdmin(user)}
        hasPhoto={Boolean(person.profileImage)}
      />

      {items.length === 0 && !personPhotos?.length && (!user || !personPhotos) ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="film" size={28} /></div>
          <p className="empty-state-title">볼 수 있는 영상이 없습니다</p>
        </div>
      ) : (
        <PersonMediaShowcase
          personId={personPhotos ? person.id : undefined}
          personName={person.name}
          items={showcaseItems}
          listQuery={listQuery}
          initialPhotos={personPhotos ?? undefined}
          currentUserId={user?.id ?? null}
          isAdminUser={isAdmin(user)}
          naverConfigured={naverConfigured()}
        />
      )}
    </div>
  );
}
