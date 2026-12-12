import { getSessionUser } from "@/lib/api-auth";
import { archivePeriods } from "@/lib/archive-month";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { readChartData } from "@/lib/music-charts";
import { prisma } from "@/lib/prisma";
import LoginRequired from "@/components/LoginRequired";
import ArchiveTimeline from "@/components/ArchiveTimeline";

export const metadata = { title: "보관함 연대기" };
export const dynamic = "force-dynamic";

export default async function Timeline({ searchParams }: { searchParams: Promise<{ person?: string; date?: string }> }) {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="보관함 연대기를 보려면 로그인하세요." />;
  const query = await searchParams;
  const person = typeof query.person === "string" ? query.person : "";
  const date = typeof query.date === "string" ? query.date : "";
  const visible = { AND: visibleMediaWhere(user), type: "VIDEO" };
  const [dates, people, charts] = await Promise.all([
    prisma.media.findMany({ where: { ...visible, ...(person && { personId: person }) }, select: { recordedAt: true, createdAt: true } }),
    prisma.person.findMany({ where: { medias: { some: visible } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    readChartData(),
  ]);
  const periods = archivePeriods(dates);
  const hits = new Map(charts.month.map(row => [row.date, row]));
  return <ArchiveTimeline key={`${person}:${date}`} people={people} person={person} date={date}
    periods={periods.map(period => {
      const hit = hits.get(period.month);
      return { ...period, song: hit ? hit.title + " · " + hit.artist : null };
    })} />;
}
