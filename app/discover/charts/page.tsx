import type { Metadata } from "next";
import LoginRequired from "@/components/LoginRequired";
import MusicChartTimeline from "@/components/MusicChartTimeline";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { chartPortraits, chartVideos, readChartData, startMusicChartUpdates } from "@/lib/music-charts";
import { chartLibraryMatches } from "@/lib/music-chart-library";
import { chartPersonMatches } from "@/lib/music-chart-person";

export const metadata: Metadata = { title: "인기곡 연대기" };
export const dynamic = "force-dynamic";

export default async function MusicChartsPage({ searchParams }: {
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  startMusicChartUpdates();
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="인기곡 연대기에서 보관함 영상도 함께 보려면 로그인하세요." />;
  const [data, saved, query] = await Promise.all([readChartData(), chartLibraryMatches(user), searchParams]);
  const people = await chartPersonMatches(data, user);
  const initialTerm = query.view === "month" ? "month" : "week";
  const initialDate = typeof query.date === "string" ? query.date : undefined;
  return <MusicChartTimeline key={JSON.stringify([initialTerm, initialDate])} data={data} saved={saved} people={people} videos={chartVideos} portraits={chartPortraits}
    canRefresh={isAdmin(user)} initialTerm={initialTerm} initialDate={initialDate} />;
}
