import type { Metadata } from "next";
import { getSessionUser } from "@/lib/api-auth";
import { discoveryConnectionStatus } from "@/lib/discovery";
import LoginRequired from "@/components/LoginRequired";
import VideoDiscovery from "@/components/VideoDiscovery";

export const metadata: Metadata = { title: "영상 탐색" };
export const dynamic = "force-dynamic";

export default async function DiscoverPage() {
  if (!await getSessionUser()) return <LoginRequired description="인물별 인기 동영상을 검색하고 링크와 요약을 저장하려면 로그인하세요." />;
  return <VideoDiscovery connection={await discoveryConnectionStatus()} />;
}
