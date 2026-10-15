export type DiscoveryPeriod = "30" | "all";

export interface DiscoveryQuota {
  day: string;
  resetTimezone: string;
  gemini: { limit: number; used: number; remaining: number; providerBlocked: boolean; available: boolean };
  youtube: { limit: number; used: number; remaining: number; providerBlocked: boolean; available: boolean };
}

export interface DiscoveryQuery {
  person: string;
  keywords: string;
  period: DiscoveryPeriod;
}

export interface VideoSummary {
  text: string;
  source: "ai-description" | "description";
  notice?: string;
}

export interface DiscoveryVideo {
  id: string;
  title: string;
  channel: string;
  publishedAt: string;
  externalViewCount: number;
  durationSec: number;
  thumbnailUrl: string;
  url: string;
  description: string;
  summary: VideoSummary;
  savedMediaId?: string;
}

export interface DiscoveryResult {
  searchId: string;
  query: DiscoveryQuery;
  searchedAt: string;
  candidateCount: number;
  items: DiscoveryVideo[];
  aiEnabled: boolean;
}

export const periodLabel = (period: DiscoveryPeriod) => period === "30" ? "최근 30일 업로드" : "전체 업로드 기간";

const markdownText = (text: string) => text.replace(/[\\`*_{}\[\]<>#|]/g, "\\$&").replace(/\r?\n/g, " ");

export function discoveryMarkdown(result: DiscoveryResult): string {
  const lines = [
    `# ${markdownText(result.query.person)} — 검색 결과 기준 Top ${result.items.length}`,
    "",
    `- 검색어: ${markdownText([result.query.person, result.query.keywords].filter(Boolean).join(" "))}`,
    `- 검색 범위: YouTube · ${periodLabel(result.query.period)}`,
    "- 정렬: 검색으로 수집한 관련 영상의 누적 조회수 높은 순",
    `- 검색 시각: ${result.searchedAt}`,
    `- 수집 후보: ${result.candidateCount}개`,
    "- 요약 근거: 제목·영상 설명. 실제 영상 내용이나 발언을 확인한 요약이 아닙니다.",
    "",
  ];
  result.items.forEach((video, index) => lines.push(
    `## ${index + 1}. ${markdownText(video.title)}`,
    `- 채널: ${markdownText(video.channel)}`,
    `- 업로드일: ${video.publishedAt.slice(0, 10)}`,
    `- YouTube 누적 조회수: ${video.externalViewCount.toLocaleString("ko-KR")}회`,
    `- 원본 링크: ${video.url}`,
    `- ${video.summary.source === "ai-description" ? "설명 기반 한국어 요약" : "영상 설명 원문 발췌"}: ${markdownText(video.summary.text)}`,
    ...(video.summary.notice ? [`- 안내: ${markdownText(video.summary.notice)}`] : []),
    "",
  ));
  return lines.join("\n");
}
