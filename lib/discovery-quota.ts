import { prisma } from "@/lib/prisma";
import type { DiscoveryQuota } from "./discovery-shared";

type Provider = "gemini" | "youtube" | "vision";
interface UsageRow { used: number; blocked: number; }
let initialized: Promise<unknown> | undefined;

export class DiscoveryQuotaError extends Error {}

export function quotaDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

// Pacific midnight is 07:00 or 08:00 UTC. Resolve it against the same
// timezone used by reserveDiscoveryQuota, including daylight saving changes.
export function nextQuotaReset(now = new Date()): number {
  const today = quotaDay(now);
  const early = Date.parse(today + "T07:00:00Z") + 86400_000;
  return quotaDay(new Date(early)) === today ? early + 3600_000 : early;
}

function dailyLimit(provider: Provider): number {
  const raw = provider === "vision" ? process.env.OUTFIT_VISION_DAILY_LIMIT : provider === "gemini" ? process.env.GEMINI_FREE_DAILY_LIMIT : process.env.YOUTUBE_FREE_DAILY_LIMIT;
  // 확인되지 않은 Google 한도를 추정하지 않는다. Gemini는 명시적으로 한도를 설정해야 호출한다.
  if (provider !== "youtube" && !raw?.trim()) return 0;
  const value = Number(raw?.trim() || "100");
  return Number.isSafeInteger(value) && value >= 0 && value <= 100_000 ? value : 0;
}

function initialize() {
  // 기존 포터블 DB도 요청 시 비파괴적으로 준비한다. Prisma migration과 같은 테이블이다.
  initialized ??= prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "ApiQuotaUsage" (
    "id" TEXT NOT NULL PRIMARY KEY, "provider" TEXT NOT NULL, "day" TEXT NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0, "blocked" BOOLEAN NOT NULL DEFAULT false
  )`.catch(error => { initialized = undefined; throw error; });
  return initialized;
}

export async function discoveryQuota(): Promise<DiscoveryQuota> {
  await initialize();
  const day = quotaDay();
  const values = await Promise.all((["gemini", "youtube"] as const).map(async provider => {
    const id = `${provider}:${day}`;
    const rows = await prisma.$queryRaw<UsageRow[]>`SELECT "used", "blocked" FROM "ApiQuotaUsage" WHERE "id" = ${id}`;
    const limit = dailyLimit(provider);
    const used = rows[0]?.used ?? 0;
    const providerBlocked = Boolean(rows[0]?.blocked);
    return { limit, used, remaining: Math.max(0, limit - used), providerBlocked, available: limit > used && !providerBlocked };
  }));
  return { day, resetTimezone: "America/Los_Angeles", gemini: values[0], youtube: values[1] };
}

export async function reserveDiscoveryQuota(provider: Provider): Promise<void> {
  const limit = dailyLimit(provider);
  if (provider === "vision" && limit === 0) throw new DiscoveryQuotaError("이미지 검색 일일 한도(OUTFIT_VISION_DAILY_LIMIT)를 설정해 주세요.");
  if (limit === 0) throw new DiscoveryQuotaError(provider === "gemini"
    ? "Gemini 일일 보호 한도를 설정해야 요약을 사용할 수 있습니다. GEMINI_FREE_DAILY_LIMIT를 무료 할당량 이하로 설정해 주세요."
    : "YouTube 검색 일일 보호 한도가 설정되지 않았거나 0입니다.");
  await initialize();
  const day = quotaDay();
  const id = `${provider}:${day}`;
  // 요청 전에 횟수를 예약한다. 여러 사용자·프로세스가 동시에 요청해도 한도를 넘지 않는다.
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO "ApiQuotaUsage" ("id", "provider", "day", "used", "blocked")
      VALUES (${id}, ${provider}, ${day}, 0, false) ON CONFLICT("id") DO NOTHING`;
    const updated = await tx.$executeRaw`UPDATE "ApiQuotaUsage" SET "used" = "used" + 1
      WHERE "id" = ${id} AND "used" < ${limit} AND "blocked" = false`;
    if (updated !== 1) throw new DiscoveryQuotaError(`${provider === "vision" ? "이미지 검색" : provider === "gemini" ? "Gemini" : "YouTube 검색"} 일일 한도에 도달해 외부 호출을 차단했습니다. 태평양 시간 자정 이후 다시 이용할 수 있습니다.`);
  });
}

export async function blockDiscoveryQuota(provider: Provider): Promise<void> {
  await initialize();
  const day = quotaDay();
  const id = `${provider}:${day}`;
  await prisma.$executeRaw`INSERT INTO "ApiQuotaUsage" ("id", "provider", "day", "used", "blocked")
    VALUES (${id}, ${provider}, ${day}, 0, true) ON CONFLICT("id") DO UPDATE SET "blocked" = true`;
}
