import Link from "next/link";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { koreanDay, musicShows, showGroups, showIds, trackNames } from "@/lib/person-collection-shared";
import { stageSong, stageSongKey, stageWeeks } from "@/lib/stage-guide";
import { loadStageGuide } from "@/lib/stage-guide-store";
import Icon from "@/components/Icon";
import LoginRequired from "@/components/LoginRequired";
import { ConfirmStageForm, StageGuidePicker } from "./StageGuideControls";
import styles from "./StageGuide.module.css";

export const metadata = { title: "무대 영상 도감" };
export const dynamic = "force-dynamic";

const weeksPerPage = 12;
const dateLabel = (date: string) => date.replaceAll("-", ".");

export default async function StageGuide({ searchParams }: { searchParams: Promise<{ person?: string; song?: string; page?: string }> }) {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="무대 영상 도감을 보려면 로그인하세요." />;
  const query = await searchParams;
  const admin = isAdmin(user);
  const people = await prisma.person.findMany({
    where: admin ? undefined : { OR: [{ medias: { none: {} } }, { medias: { some: { isHidden: false, deletedAt: null } } }] },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  const person = people.find(row => row.id === query.person);
  const { appearances, criteria } = person ? await loadStageGuide(person, admin) : { appearances: [], criteria: undefined };
  const requested = person ? stageSong(query.song) : "";
  const songs = new Map<string, string>();
  for (const value of [...appearances.map(episode => episode.song), ...trackNames(criteria?.tracks ?? ""), requested]) {
    const clean = stageSong(value);
    if (clean && !songs.has(stageSongKey(clean))) songs.set(stageSongKey(clean), clean);
  }
  const songOptions = [...songs.values()].sort((a, b) => a.localeCompare(b, "ko"));
  const song = songs.get(stageSongKey(requested)) ?? songOptions[0] ?? "";
  const weeks = stageWeeks(appearances, song);
  const shows = showIds.filter(show => showGroups[0].ids.includes(show) || criteria?.shows.includes(show) || weeks.some(week => week.cells[show]?.length));
  const pageCount = Math.max(1, Math.ceil(weeks.length / weeksPerPage));
  const parsedPage = Number(query.page);
  const page = Number.isSafeInteger(parsedPage) ? Math.min(pageCount, Math.max(1, parsedPage)) : 1;
  const guideLink = (index: number) => `/discover/stages?${new URLSearchParams({ person: person?.id ?? "", song, ...(index > 1 ? { page: String(index) } : {}) })}`;

  return <section className={styles.guide}>
    <header className={styles.hero}>
      <div className={styles.title}><Icon name="calendar" size={26} /><h1>무대 영상 도감</h1></div>
      <p>가수와 곡을 선택해 방송별 무대 영상과 보관 여부를 확인하세요.</p>
      <StageGuidePicker people={people} person={person?.id ?? ""} songs={songOptions} song={song} />
    </header>
    {weeks.length > 0 && person ? <>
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
                return <div className={styles.episode} key={episode.date}>
                  <time dateTime={episode.date}>{dateLabel(episode.date)}</time>
                  <Link className={styles[episode.status]} href={playback ?? `/discover?${params}`} prefetch={false}
                    aria-label={`${musicShows[show]} ${episode.date} ${playback ? "보유 영상 재생" : "미보유 영상 검색"}`}>
                    <Icon name={playback ? "play" : "search"} size={14} />{playback ? "보유" : "미보유"}
                  </Link>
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
      <p>{person ? (song ? "확인된 방송일 정보가 없습니다." : "곡명과 방송일이 확인된 무대 정보가 없습니다.") : "가수를 선택하면 확인된 무대를 볼 수 있습니다."}</p>
    </div>}
    {person && admin && <ConfirmStageForm key={`${person.id}:${song}`} person={person.id} song={song} today={koreanDay()} />}
  </section>;
}
