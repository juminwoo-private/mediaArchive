import type { Metadata } from "next";
import { cache, Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { EMPTY_FILTER, toLibraryQuery } from "@/lib/media-filter";
import { getThumbnailSrc } from "@/lib/media-url";
import { isExternalLinkPath } from "@/lib/external-media";
import Icon from "@/components/Icon";
import MediaCard from "@/components/MediaCard";
import PersonAvatar from "@/components/PersonAvatar";
import PersonPhotoEditor from "@/components/PersonPhotoEditor";
import PersonProfile from "@/components/PersonProfile";
import ArtistAlbums from "@/components/ArtistAlbums";
import { getPersonProfile } from "@/lib/person-profile";
import { isFollowingArtist } from "@/lib/artist-follow";
import { detectAnniversaries } from "@/lib/anniversary";
import ArtistFollowButton from "@/components/ArtistFollowButton";
import AnniversaryBanner from "@/components/AnniversaryBanner";
import PersonMediaShowcase from "@/components/PersonMediaShowcase";
import { ensureMarkerSchema } from "@/lib/media-markers";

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

  const [media, profile, following] = await Promise.all([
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
  ]);
  if (media.length === 0 && !isAdmin(user) && !user?.secretMode) {
    const anyHiddenOrDeleted = await prisma.media.count({ where: { personId: id } });
    if (anyHiddenOrDeleted > 0) notFound();
  }
  const userState = await getUserMediaState(user?.id ?? null, { mediaIds: media.map(m => m.id) });
  const albumMedia = media.map(m => ({ id: m.id, type: m.type, title: m.title, memo: m.memo, chapters: m.markers }));
  const items = media.map(m => ({
    id: m.id,
    title: m.title,
    type: m.type,
    isExternal: isExternalLinkPath(m.filePath),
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
  const anniversaries = profile ? detectAnniversaries(profile.facts) : [];
  const showcaseItems = items.map(m => ({
    id: m.id,
    title: m.title,
    recordedAt: m.recordedAt ? new Date(m.recordedAt).toISOString() : null,
    thumbnailPath: m.thumbnailPath ?? null,
    durationSec: m.durationSec ?? null,
    isFavorite: m.isFavorite,
    watchState: m.watchState,
  }));

  return (
    <div className="person-page">
      <AnniversaryBanner personName={person.name} matches={anniversaries} />
      <header className="person-hero">
        <PersonAvatar
          person={person}
          className="avatar person-hero-avatar"
          fallbackSrc={cover ? getThumbnailSrc(cover.id, cover.thumbnailPath) : null}
        />
        <div className="person-hero-body">
          <h1 className="person-name">{person.name}</h1>
          <p className="person-stats">
            <span><strong>{items.length.toLocaleString()}</strong> 영상</span>
            <span><strong>{views.toLocaleString()}</strong> 조회</span>
            {user && <span><strong>{favorites.toLocaleString()}</strong> 즐겨찾기</span>}
            {latest && <span>최근 추가 {new Date(latest.createdAt).toLocaleDateString("ko-KR")}</span>}
          </p>
          <div className="person-actions">
            {query.albums !== "1" && <ArtistFollowButton personId={id} following={following} returnTo={`/persons/${encodeURIComponent(id)}`} />}
            {latest && (
              <Link href={`/play/${latest.id}${listQuery}`} className="btn btn-primary btn-sm">
                <Icon name="play" size={15} />
                모두 재생
              </Link>
            )}
            {videoCount > 0 && (
              <Link href={`/shorts?person=${person.id}`} className="btn btn-secondary btn-sm">
                <Icon name="smartphone" size={15} />
                쇼츠로 보기
              </Link>
            )}
            <Link href={`/${listQuery}`} className="btn btn-ghost btn-sm">
              <Icon name="search" size={15} />
              라이브러리에서 찾기
            </Link>
          </div>
          {isAdmin(user) && <PersonPhotoEditor personId={person.id} hasPhoto={Boolean(person.profileImage)} />}
        </div>
      </header>

      <Suspense key={JSON.stringify([query.albums, query.q, query.artist, query.album, query.albumPage])}
        fallback={<section id="artist-albums" className="card card-body" role="status">앨범 정보를 불러오는 중…</section>}>
        <ArtistAlbums person={person} query={query} media={albumMedia} listQuery={listQuery} following={following} />
      </Suspense>

      <PersonProfile
        personId={person.id}
        profile={profile && { ...profile, fetchedOn: profile.fetchedAt?.toLocaleDateString("ko-KR") ?? null }}
        canEdit={isAdmin(user)}
        hasPhoto={Boolean(person.profileImage)}
      />

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="film" size={28} /></div>
          <p className="empty-state-title">볼 수 있는 영상이 없습니다</p>
        </div>
      ) : (
        <section aria-labelledby="person-media-title">
          <h2 className="section-title" id="person-media-title">
            <Icon name="film" size={18} />
            영상
          </h2>
          <PersonMediaShowcase personName={person.name} items={showcaseItems} listQuery={listQuery}>
            <div className="media-grid">
              {items.map((m, index) => (
                <MediaCard key={m.id} media={m} listQuery={listQuery} eager={index < 4} />
              ))}
            </div>
          </PersonMediaShowcase>
        </section>
      )}
    </div>
  );
}
