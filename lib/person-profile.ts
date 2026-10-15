// 인물 소개·프로필 표 (서버 전용). 표는 기존 DB에 자동으로 만들어 prisma db push 없이 동작한다.
import { prisma } from "@/lib/prisma";
import type { Fact } from "@/lib/namu-wiki";

export const MAX_SUMMARY = 2000;
export const MAX_FACTS = 30;
export const MAX_FACT_LABEL = 30;
export const MAX_FACT_VALUE = 300;

let ready: Promise<void> | undefined;

// prisma/schema.prisma의 PersonProfile과 같은 정의 (prisma migrate diff 출력)
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS "PersonProfile" (
  "personId" TEXT NOT NULL PRIMARY KEY,
  "wikiUrl" TEXT,
  "summary" TEXT NOT NULL DEFAULT '',
  "facts" TEXT NOT NULL DEFAULT '[]',
  "fetchedAt" DATETIME,
  CONSTRAINT "PersonProfile_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`;

export function ensurePersonProfileSchema(): Promise<void> {
  ready ??= prisma.$executeRawUnsafe(CREATE_TABLE).then(() => {}).catch(error => { ready = undefined; throw error; });
  return ready;
}

export interface PersonProfileData {
  wikiUrl: string | null;
  summary: string;
  facts: Fact[];
  fetchedAt: Date | null;
}

export async function getPersonProfile(personId: string): Promise<PersonProfileData | null> {
  await ensurePersonProfileSchema();
  const row = await prisma.personProfile.findUnique({ where: { personId } });
  if (!row) return null;
  return { wikiUrl: row.wikiUrl, summary: row.summary, facts: parseFacts(JSON.parse(row.facts)) ?? [], fetchedAt: row.fetchedAt };
}

/** [["라벨", "값"], ...] 형식만 받아 길이를 자른다. 빈 줄은 뺀다. 형식이 틀리면 null */
export function parseFacts(value: unknown): Fact[] | null {
  if (!Array.isArray(value)) return null;
  const facts: Fact[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || typeof item[1] !== "string") return null;
    const label = item[0].trim().slice(0, MAX_FACT_LABEL);
    const text = item[1].trim().slice(0, MAX_FACT_VALUE);
    if (label && text) facts.push([label, text]);
  }
  return facts.slice(0, MAX_FACTS);
}
