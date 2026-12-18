import { prisma } from "@/lib/prisma";
import { followedArtistIds } from "@/lib/artist-follow";

export type ArtistOnboardingStatus = "completed" | "skipped";

export interface ArtistOnboardingRecord {
  status: ArtistOnboardingStatus;
  updatedAt: string;
}

const onboardingKey = (userId: string) => `ONBOARDING_ARTISTS:${userId}`;
const homePreferencesKey = (userId: string) => `HOME_PREFERENCES:${userId}`;

export interface NewAccountEligibilityInput {
  hasOnboardingRecord: boolean;
  watchProgressCount: number;
  hasHomePreferences: boolean;
  followedCount: number;
  selectableArtistCount: number;
}

/**
 * 시청 기록·홈 설정·팔로우·온보딩 완료 이력이 모두 없는 완전히 새 계정만 자동 표시 대상이 된다.
 * 선택 가능한 가수가 0명이면 빈 선택 화면을 건너뛴다.
 */
export function isNewAccountForArtistOnboarding(input: NewAccountEligibilityInput): boolean {
  return (
    !input.hasOnboardingRecord &&
    input.watchProgressCount === 0 &&
    !input.hasHomePreferences &&
    input.followedCount === 0 &&
    input.selectableArtistCount > 0
  );
}

export async function getArtistOnboardingState(userId: string): Promise<ArtistOnboardingRecord | null> {
  const row = await prisma.settings.findUnique({ where: { key: onboardingKey(userId) }, select: { value: true } });
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<ArtistOnboardingRecord> | null;
    if (parsed?.status === "completed" || parsed?.status === "skipped") {
      return {
        status: parsed.status,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    }
  } catch { /* ignore invalid json */ }
  return null;
}

export async function setArtistOnboardingState(userId: string, status: ArtistOnboardingStatus): Promise<ArtistOnboardingRecord> {
  const record: ArtistOnboardingRecord = { status, updatedAt: new Date().toISOString() };
  const key = onboardingKey(userId);
  const value = JSON.stringify(record);
  await prisma.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
  return record;
}

export async function shouldAutoShowArtistOnboarding(userId: string, selectableArtistCount: number): Promise<boolean> {
  if (selectableArtistCount <= 0) return false;
  const [onboardingRow, homePrefRow, watchProgressCount, follows] = await Promise.all([
    prisma.settings.findUnique({ where: { key: onboardingKey(userId) }, select: { key: true } }),
    prisma.settings.findUnique({ where: { key: homePreferencesKey(userId) }, select: { key: true } }),
    prisma.watchProgress.count({ where: { userId } }),
    followedArtistIds(userId),
  ]);
  return isNewAccountForArtistOnboarding({
    hasOnboardingRecord: Boolean(onboardingRow),
    watchProgressCount,
    hasHomePreferences: Boolean(homePrefRow),
    followedCount: follows.length,
    selectableArtistCount,
  });
}
