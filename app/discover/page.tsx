import type { Metadata } from "next";
import { getSessionUser } from "@/lib/api-auth";
import { discoveryConnectionStatus } from "@/lib/discovery";
import LoginRequired from "@/components/LoginRequired";
import VideoDiscovery from "@/components/VideoDiscovery";

export const metadata: Metadata = { title: "영상 탐색" };
export const dynamic = "force-dynamic";

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<{ person?: string; keywords?: string; period?: string }> }) {
  if (!await getSessionUser()) return <LoginRequired description="인물별 인기 동영상을 검색하고 링크와 요약을 저장하려면 로그인하세요." />;
  const query = await searchParams;
  const initialPerson = typeof query.person === "string" ? query.person.slice(0, 80) : "";
  const initialKeywords = typeof query.keywords === "string" ? query.keywords.slice(0, 120) : "";
  const period = query.period === "all" ? "all" : "30";
  return <VideoDiscovery key={JSON.stringify([initialPerson, initialKeywords, period])} connection={await discoveryConnectionStatus()}
    initialPerson={initialPerson} initialKeywords={initialKeywords} initialPeriod={period} />;
}
