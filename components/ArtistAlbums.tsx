import Link from "next/link";
import Form from "next/form";
import { Suspense } from "react";
import AlbumArtwork from "./AlbumArtwork";
import AlbumPanelPosition from "./AlbumPanelPosition";
import ArtistFollowButton from "./ArtistFollowButton";
import Icon from "./Icon";
import { albumTracks, chapterSongKeys, loadDiscography, trackMatches, videoSongKeys } from "@/lib/artist-discography";
import { formatDuration } from "@/lib/format-media";
import styles from "./ArtistAlbums.module.css";

type Search = Record<string, string | string[] | undefined>;
type ChapterRef = { id: string; label: string; startSec: number };
type Props = {
  person: { id: string; name: string };
  query: Search;
  media: { id: string; type: string; title: string; memo: string | null; chapters?: ChapterRef[] }[];
  listQuery: string;
  following: boolean | null;
};

function playHrefWithTime(mediaId: string, listQuery: string, startSec?: number | null): string {
  const params = new URLSearchParams(listQuery.startsWith("?") ? listQuery.slice(1) : listQuery);
  if (typeof startSec === "number" && Number.isFinite(startSec) && startSec >= 0) {
    params.set("t", String(Math.floor(startSec)));
  }
  const qs = params.toString();
  return `/play/${mediaId}${qs ? `?${qs}` : ""}`;
}

const ALBUMS_PER_PAGE = 16;

async function playableTrackCount(album: { id: number; count: number }, localKeys: string[][]) {
  if (!localKeys.length) return { count: 0, complete: true };
  try {
    const tracks = await albumTracks(album.id, album.count);
    return {
      count: tracks.filter(track => localKeys.some(keys => trackMatches(track.name, keys))).length,
      complete: tracks.length > 0 && tracks.length >= album.count,
    };
  } catch {
    return { count: 0, complete: false };
  }
}

async function AlbumAvailability({ result }: { result: ReturnType<typeof playableTrackCount> }) {
  const { count, complete } = await result;
  const label = count ? `${count}곡 감상 가능${complete ? "" : " (확인된 곡)"}`
    : complete ? "연결 영상 없음" : "연결 여부 확인 불가";
  return <small className={styles.availability} data-playable={count > 0}>{label}</small>;
}

export default async function ArtistAlbums({ person, query, media, listQuery, following }: Props) {
  const path = `/persons/${encodeURIComponent(person.id)}`;
  const search = (typeof query.q === "string" && query.q.trim().slice(0, 100)) || person.name;
  const requestedPage = typeof query.albumPage === "string" ? Number(query.albumPage) : 1;
  const href = (artist?: number, album?: number, page = 1) => {
    const params = new URLSearchParams({ albums: "1" });
    if (search !== person.name) params.set("q", search);
    if (artist) params.set("artist", String(artist));
    if (album) params.set("album", String(album));
    if (page > 1) params.set("albumPage", String(page));
    return `${path}?${params}#artist-albums`;
  };
  if (query.albums !== "1") return (
    <section id="artist-albums" className={styles.entry}>
      <div><h2 className="section-title"><Icon name="disc" size={20} /> 앨범별로 보기</h2>
        <p>{person.name}의 발매 앨범과 수록곡을 보고 보관함 영상으로 재생하세요.</p></div>
      <Link className="btn btn-secondary" prefetch={false} href={href()}>앨범 찾아보기 <Icon name="chevronRight" size={16} /></Link>
    </section>
  );

  const searchForm = (
    <Form action={`${path}#artist-albums`} prefetch={false} className={styles.search}>
      <input type="hidden" name="albums" value="1" />
      <input key={search} className="input-field" name="q" defaultValue={search} required maxLength={100} aria-label="음악 카탈로그에서 찾을 가수 이름" />
      <button className="btn btn-secondary" type="submit">가수 검색</button>
    </Form>
  );
  let content;
  const data = await loadDiscography(search, query.artist, query.album).catch(() => null);
  if (!data) {
    content = <><p role="status">발매 정보를 불러오지 못했습니다. 잠시 후 다시 시도하세요.</p>{searchForm}</>;
  } else if (data.view === "artists") {
    const { artists } = data;
    content = <>{searchForm}<p>{artists.length ? "앨범을 볼 가수를 선택하세요." : "찾은 가수가 없습니다. 영문명이나 그룹명으로 다시 찾아보세요."}</p>
      <div className={styles.choices}>{artists.map(a => <Link className="btn btn-secondary" prefetch={false} key={a.id} href={href(a.id)}>{a.name}</Link>)}</div></>;
  } else if (data.view === "albums") {
    const { artist, releases } = data;
    const pageCount = Math.max(1, Math.ceil(releases.length / ALBUMS_PER_PAGE));
    const page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, pageCount)) : 1;
    const pageReleases = releases.slice((page - 1) * ALBUMS_PER_PAGE, page * ALBUMS_PER_PAGE);
    const localKeys = media
      .filter(m => m.type === "VIDEO")
      .flatMap(m => [
        videoSongKeys(m.title, m.memo, [person.name, artist.name]),
        ...(m.chapters ?? []).map(ch => chapterSongKeys(ch.label, [person.name, artist.name])),
      ]);
    const counts: ReturnType<typeof playableTrackCount>[] = [];
    // Display covers immediately and cap concurrent catalogue calls.
    for (let offset = 0; offset < pageReleases.length; offset += 4) {
      const previous = Promise.all(counts.slice(-4));
      counts.push(...pageReleases.slice(offset, offset + 4).map(release =>
        previous.then(() => playableTrackCount(release, localKeys))));
    }
    const choose = new URLSearchParams({ albums: "1", artist: "choose", q: search });
    content = <>
      <div className={styles.meta}><strong>{artist.name} · 앨범 {releases.length}개</strong>
        <Link prefetch={false} href={`${path}?${choose}#artist-albums`}>다른 가수 선택</Link></div>
      {!releases.length && <p>이 가수의 발매 앨범을 찾지 못했습니다.</p>}
      <ul className={styles.shelf}>{pageReleases.map((a, index) => <li key={a.id}>
        <Link prefetch={false} href={href(artist.id, a.id, page)} className={styles.jacket}>
          <AlbumArtwork src={a.cover} eager={index < 4} />
          <strong>{a.name}</strong><small>{[a.date.slice(0, 4), a.count ? `${a.count}곡` : ""].filter(Boolean).join(" · ")}</small>
          <Suspense fallback={<small className={styles.availability}>연결 영상 확인 중…</small>}>
            <AlbumAvailability result={counts[index]} />
          </Suspense>
        </Link></li>)}</ul>
      {pageCount > 1 && <nav className={styles.choices} aria-label="앨범 목록 페이지">
        {page > 1 && <Link className={styles.back} href={href(artist.id, undefined, page - 1)} prefetch={false}>이전 앨범</Link>}
        <span>{page} / {pageCount}</span>
        {page < pageCount && <Link className={styles.back} href={href(artist.id, undefined, page + 1)} prefetch={false}>다음 앨범</Link>}
      </nav>}
    </>;
  } else {
    const { artist, album, tracks } = data;
    const local = media
      .filter(m => m.type === "VIDEO")
      .map(m => ({
        ...m,
        keys: videoSongKeys(m.title, m.memo, [person.name, artist.name]),
        chapterEntries: (m.chapters ?? []).map(ch => ({
          ...ch,
          keys: chapterSongKeys(ch.label, [person.name, artist.name]),
        })),
      }));
    const matchedTracks = tracks.map(track => {
      const entries: { key: string; mediaId: string; title: string; chapterLabel: string | null; startSec: number | null }[] = [];
      for (const m of local) {
        const matchedChapters = m.chapterEntries.filter(ch => trackMatches(track.name, ch.keys));
        if (matchedChapters.length > 0) {
          for (const ch of matchedChapters) {
            entries.push({
              key: `${m.id}:${ch.id}`,
              mediaId: m.id,
              title: m.title,
              chapterLabel: ch.label,
              startSec: Math.floor(ch.startSec),
            });
          }
        } else if (trackMatches(track.name, m.keys)) {
          entries.push({
            key: m.id,
            mediaId: m.id,
            title: m.title,
            chapterLabel: null,
            startSec: null,
          });
        }
      }
      return { ...track, entries };
    });
    const playableCount = matchedTracks.filter(track => track.entries.length).length;
    content = <>
      <Link className={styles.back} prefetch={false} href={href(artist.id, undefined, Number.isSafeInteger(requestedPage) ? requestedPage : 1)}><Icon name="arrowLeft" size={16} /> {artist.name} 앨범 목록</Link>
      <div className={styles.record}><AlbumArtwork key={album.id} src={album.cover} detail eager />
        <div><h3>{album.name}</h3><p>{artist.name} · {album.date || "발매일 미상"} · {album.count}곡{playableCount > 0 && ` · ${playableCount}곡 감상 가능`}</p></div></div>
      {!playableCount && local.length > 0 && <div className={styles.albumFallback}>
        <strong>보관함에서 볼 수 있는 {person.name} 무대</strong>
        <ul>{local.slice(0, 3).map(m => <li key={m.id}>
          <Link href={`/play/${m.id}${listQuery}`}><Icon name="play" size={14} />{m.title}</Link>
        </li>)}</ul>
        {local.length > 3 && <Link className={styles.back} href={`/library${listQuery}`}>{person.name} 영상 모두 보기 <Icon name="chevronRight" size={15} /></Link>}
      </div>}
      <ol className={styles.tracks}>{matchedTracks.map(t =>
        <li key={t.id} data-playable={t.entries.length > 0}><span className={styles.number}>{t.disc > 1 ? `${t.disc}–` : ""}{String(t.number).padStart(2, "0")}</span>
          <div><strong>{t.name}</strong>{t.entries.map(entry => (
            <Link key={entry.key} href={playHrefWithTime(entry.mediaId, listQuery, entry.startSec)}>
              <Icon name="play" size={12} />
              <span>{entry.title}</span>
              {entry.chapterLabel && (
                <span className={styles.chapterTag}>
                  {formatDuration(entry.startSec ?? 0)} · {entry.chapterLabel}
                </span>
              )}
            </Link>
          ))}</div>
          <small>{t.entries.length ? `보관함 ${t.entries.length}개` : "연결 영상 없음"}</small></li>
      )}</ol>
      {tracks.length < album.count && <p>카탈로그에서 수록곡 {album.count}곡 중 {tracks.length}곡의 정보를 제공하고 있습니다.</p>}
    </>;
  }
  return <section id="artist-albums" tabIndex={-1} aria-labelledby="albums-heading" className={styles.panel}>
    <AlbumPanelPosition />
    <header><h2 className="section-title" id="albums-heading"><Icon name="disc" size={20} /> 앨범별로 보기</h2>
      <div className={styles.choices}>
        <ArtistFollowButton personId={person.id} following={following} returnTo={href()} />
        <Link href={`${path}#artist-albums`} className={styles.back}>접기 <Icon name="chevronUp" size={14} /></Link>
      </div>
    </header>
    {content}<small className={styles.credit}>발매 정보 · Apple iTunes</small>
  </section>;
}
