import Link from "next/link";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { getYouTubeVideoId } from "@/lib/media-url";
import { koreanDay, musicShows, showGroups, showIds, trackNames } from "@/lib/person-collection-shared";
import { pickPreferredStageSong, stageSong, stageSongsMatch, stageWeeks, validStageDate } from "@/lib/stage-guide";
import { buildActiveQueueLookup, isUrlInActiveQueue, MAX_BULK_STAGE_ADD } from "@/lib/stage-guide-add";
import { loadStageGuide } from "@/lib/stage-guide-store";
import Icon from "@/components/Icon";
import LoginRequired from "@/components/LoginRequired";
import {
  AddMissingStageButtons,
  BulkAddMissingStages,
  ConfirmStageForm,
  ScanStagesButton,
  StageGuidePicker,
  type MissingStageAddItem,
} from "./StageGuideControls";
import styles from "./StageGuide.module.css";

export const metadata = { title: "무대 영상 도감" };
export const dynamic = "force-dynamic";

const weeksPerPage = 12;
const dateLabel = (date: string) => date.replaceAll("-", ".");

export default async function StageGuide({ searchParams }: { searchParams: Promise<{ person?: string; song?: string; from?: string; to?: string; page?: string }> }) {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="무대 영상 도감을 보려면 로그인하세요." />;
  const query = await searchParams;
  const admin = isAdmin(user);
  const today = koreanDay();
  let from = typeof query.from === "string" && validStageDate(query.from, today) ? query.from : "";
  let to = typeof query.to === "string" && validStageDate(query.to, today) ? query.to : "";
  if (from && to && from > to) [from, to] = [to, from];
  const people = await prisma.person.findMany({
    where: admin ? undefined : { OR: [{ medias: { none: {} } }, { medias: { some: { isHidden: false, deletedAt: null } } }] },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  const person = people.find(row => row.id === query.person);
  const { appearances, criteria, videos } = person
    ? await loadStageGuide(person, admin)
    : { appearances: [], criteria: undefined, videos: [] };
  const requested = person ? stageSong(query.song) : "";
  const songGroups: string[][] = [];
  for (const value of [...appearances.map(episode => episode.song), ...videos.map(video => video.song), ...trackNames(criteria?.tracks ?? ""), requested]) {
    const clean = stageSong(value);
    if (!clean) continue;
    const group = songGroups.find(members => members.some(existing => stageSongsMatch(existing, clean)));
    if (group) {
      if (!group.includes(clean)) group.push(clean);
    } else {
      songGroups.push([clean]);
    }
  }
  const songOptions = songGroups.map(group => pickPreferredStageSong(group)).sort((a, b) => a.localeCompare(b, "ko"));
  const song = (requested ? songOptions.find(opt => stageSongsMatch(opt, requested)) : undefined) ?? songOptions[0] ?? "";
  const weeks = stageWeeks(appearances, song, { from: from || undefined, to: to || undefined });
  const shows = showIds.filter(show => showGroups[0].ids.includes(show) || criteria?.shows.includes(show) || weeks.some(week => week.cells[show]?.length));
  const pageCount = Math.max(1, Math.ceil(weeks.length / weeksPerPage));
  const parsedPage = Number(query.page);
  const page = Number.isSafeInteger(parsedPage) ? Math.min(pageCount, Math.max(1, parsedPage)) : 1;
  const guideLink = (index: number) => `/discover/stages?${new URLSearchParams({
    person: person?.id ?? "",
    song,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(index > 1 ? { page: String(index) } : {}),
  })}`;
  const datedVideos = new Set(appearances.map(episode => episode.mediaId));
  const undated = videos.filter(video => !datedVideos.has(video.id) && video.song && stageSongsMatch(video.song, song));
  const otherVideos = !weeks.length && !undated.length ? videos.filter(video => !video.song) : [];
  const related = undated.length ? undated : otherVideos;
  const discoverHref = person && `/discover?${new URLSearchParams({ person: person.name, keywords: [song, "무대"].filter(Boolean).join(" "), period: "all" })}`;
  const cellList = weeks.flatMap(week => shows.flatMap(show => week.cells[show] ?? []));
  const ownedCount = cellList.filter(cell => cell.status === "owned").length;
  const missingCount = cellList.filter(cell => cell.status === "missing").length;
  const activeJobs = weeks.length > 0 && person && admin
    ? await prisma.downloadJob.findMany({ where: { status: { in: ["QUEUED", "RUNNING"] } }, select: { url: true } })
    : [];
  const activeQueue = buildActiveQueueLookup(activeJobs.map(job => job.url));
  const queuedCount = cellList.filter(
    cell => cell.status === "missing" && cell.sourceUrl && isUrlInActiveQueue(cell.sourceUrl, activeQueue),
  ).length;
  const addableMissing: MissingStageAddItem[] = [];
  if (admin && person && weeks.length > 0) {
    const seenMissing = new Set<string>();
    for (const cell of cellList) {
      if (cell.status !== "missing" || !cell.sourceUrl) continue;
      if (isUrlInActiveQueue(cell.sourceUrl, activeQueue)) continue;
      const dedupKey = getYouTubeVideoId(cell.sourceUrl) ?? cell.sourceUrl;
      if (seenMissing.has(dedupKey)) continue;
      seenMissing.add(dedupKey);
      addableMissing.push({
        url: cell.sourceUrl,
        show: cell.show,
        date: cell.date,
        song: cell.song,
      });
    }
  }

  return <section className={styles.guide}>
    <header className={styles.hero}>
      <div className={styles.title}><Icon name="calendar" size={26} /><h1>무대 영상 도감</h1></div>
      <p>가수와 곡을 선택해 방송별 무대 영상과 보관 여부를 확인하세요.</p>
      <StageGuidePicker key={`picker:${person?.id ?? ""}:${song}:${from}:${to}`} people={people} person={person?.id ?? ""} songs={songOptions} song={song} from={from} to={to} today={today} />
      {person && song && admin && <ScanStagesButton key={`scan:${person.id}:${song}:${from}:${to}`} person={person.id} song={song} from={from} to={to} />}
    </header>
    {weeks.length > 0 && person ? <>
      <div className={styles.summaryBar}>
        <div className={styles.summary} aria-label="도감 요약">
          <span className={styles.owned}>보유 {ownedCount}개</span>
          <span className={styles.missing}>미보유 {missingCount}개</span>
          {queuedCount > 0 && (
            <Link className={styles.queued} href="/downloads" prefetch={false}>
              <Icon name="clock" size={14} />대기 중 {queuedCount}개
            </Link>
          )}
        </div>
        {admin && addableMissing.length > 0 && (
          <BulkAddMissingStages key={`bulk:${person.id}:${song}:${from}:${to}`} personId={person.id} items={addableMissing} maxBatch={MAX_BULK_STAGE_ADD} />
        )}
      </div>
      <div className={styles.matrix} tabIndex={0} role="region" aria-label={`${person.name} ${song}의 방송별 무대`}>
        <table>
          <caption className="sr-only">{person.name} · {song}의 방송 주차별 무대</caption>
          <thead><tr><th scope="col">방송 주간</th>{shows.map(show => <th key={show} scope="col">{musicShows[show]}</th>)}</tr></thead>
          <tbody>{weeks.slice((page - 1) * weeksPerPage, page * weeksPerPage).map(week => (
            <tr key={week.monday}>
              <th scope="row"><time dateTime={week.monday}>{dateLabel(week.monday)}</time><span>– <time dateTime={week.sunday}>{dateLabel(week.sunday)}</time></span></th>
              {shows.map(show => <td key={show}>{week.cells[show]?.map(episode => {
                const params = new URLSearchParams({ person: person.name, keywords: `${song} ${musicShows[show]} ${episode.date.slice(2).replaceAll("-", "")}`, period: "all" });
                const playback = episode.mediaId ? `/play/${encodeURIComponent(episode.mediaId)}?${new URLSearchParams({ return: guideLink(page) })}` : null;
                const isQueued = episode.status === "missing" && Boolean(episode.sourceUrl && isUrlInActiveQueue(episode.sourceUrl, activeQueue));
                return <div className={styles.episode} key={episode.date}>
                  <time dateTime={episode.date}>{dateLabel(episode.date)}</time>
                  {playback ? (
                    <Link className={styles.owned} href={playback} prefetch={false}
                      aria-label={`${musicShows[show]} ${episode.date} 보유 영상 재생`}>
                      <Icon name="play" size={14} />보유
                    </Link>
                  ) : isQueued ? (
                    <Link className={styles.queued} href="/downloads" prefetch={false}
                      aria-label={`${musicShows[show]} ${episode.date} 다운로드 대기 중`}>
                      <Icon name="clock" size={14} />대기 중
                    </Link>
                  ) : (
                    <>
                      <Link className={styles.missing} href={`/discover?${params}`} prefetch={false}
                        aria-label={`${musicShows[show]} ${episode.date} 미보유 영상 검색`}>
                        <Icon name="search" size={14} />미보유
                      </Link>
                      {admin && episode.sourceUrl && (
                        <AddMissingStageButtons
                          key={`${episode.date}:${episode.sourceUrl}`}
                          personId={person.id}
                          item={{ url: episode.sourceUrl, show, date: episode.date, song: episode.song }}
                        />
                      )}
                    </>
                  )}
                  {episode.sourceUrl && <a className={styles.evidence} href={episode.sourceUrl} target="_blank" rel="noreferrer">방송 근거</a>}
                </div>;
              }) ?? <span className={styles.unknown}>확인 정보 없음</span>}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {pageCount > 1 && <nav className={styles.pager} aria-label="방송 주차 페이지">
        {page > 1 && <Link className="btn btn-secondary btn-sm" href={guideLink(page - 1)}>이전</Link>}
        <span>{page} / {pageCount}</span>
        {page < pageCount && <Link className="btn btn-secondary btn-sm" href={guideLink(page + 1)}>다음</Link>}
      </nav>}
    </> : <div className={styles.empty}>
      <Icon name="calendar" size={25} />
      <p>{person ? "주차별 표에 표시할 방송 정보가 아직 없습니다." : "가수를 선택하면 확인된 무대를 볼 수 있습니다."}</p>
      {discoverHref && <Link className="btn btn-secondary btn-sm" href={discoverHref} prefetch={false}>
        <Icon name="search" size={16} />{person?.name} 무대 검색
      </Link>}
    </div>}
    {related.length > 0 && <section className={styles.related}>
      <h2>{undated.length ? "이 곡의 다른 보관 영상" : "곡명이 확인되지 않은 보관 영상"}</h2>
      <p>{undated.length ? "방송 정보가 부족해 주차별 표에 표시되지 않은 영상입니다." : "영상 제목을 눌러 보관함에서 바로 재생할 수 있습니다."}</p>
      <ul>
        {related.slice(0, 12).map(video => <li key={video.id}>
          <Link href={`/play/${encodeURIComponent(video.id)}?${new URLSearchParams({ return: guideLink(page) })}`} prefetch={false}>
            <Icon name="play" size={15} /><span>{video.title}</span>
          </Link>
          {video.show && <small>{musicShows[video.show]}</small>}
        </li>)}
      </ul>
      {person && <Link className="btn btn-secondary btn-sm" href={`/library?${new URLSearchParams({ person: person.name })}`}>이 가수의 보관함 보기</Link>}
    </section>}
    {person && admin && <ConfirmStageForm key={`confirm:${person.id}:${song}`} person={person.id} song={song} today={koreanDay()} />}
  </section>;
}
