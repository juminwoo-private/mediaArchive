// 인물 소개·프로필 표 (서버 전용). 표는 기존 DB에 자동으로 만들어 prisma db push 없이 동작한다.
import { prisma } from "@/lib/prisma";
import { normalizeNamuUrl, type Fact, type WikiMember } from "@/lib/namu-wiki";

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
  members: WikiMember[];
  fetchedAt: Date | null;
}

export async function getPersonProfile(personId: string): Promise<PersonProfileData | null> {
  await ensurePersonProfileSchema();
  const row = await prisma.personProfile.findUnique({ where: { personId } });
  if (!row) return null;
  return { wikiUrl: row.wikiUrl, summary: row.summary, ...readProfileContent(row.facts), fetchedAt: row.fetchedAt };
}

/** 기존 facts 배열도 읽는다. 멤버가 있는 프로필은 같은 JSON 칸에 { facts, members }로 저장한다. */
export function readProfileContent(raw: string): { facts: Fact[]; members: WikiMember[] } {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? { facts: parseFacts(value) ?? [], members: [] }
      : { facts: parseFacts(value?.facts) ?? [], members: parseMembers(value?.members ?? []) ?? [] };
  } catch { return { facts: [], members: [] }; }
}

export function encodeProfileContent(facts: Fact[], members: WikiMember[]): string {
  return JSON.stringify(members.length ? { facts, members } : facts);
}

export function parseMembers(value: unknown): WikiMember[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const members: WikiMember[] = [];
  for (const item of value) {
    if (!item || typeof item.name !== "string" || !item.name.trim()
      || ["birthDate", "nationality", "position"].some(field => typeof item[field] !== "string")) return null;
    const wikiUrl = item.wikiUrl == null || item.wikiUrl === "" ? null : typeof item.wikiUrl === "string" ? normalizeNamuUrl(item.wikiUrl) : null;
    if (item.wikiUrl && !wikiUrl) return null;
    const member = { name: item.name.trim().slice(0, 40), wikiUrl, birthDate: item.birthDate.trim().slice(0, 40), nationality: item.nationality.trim().slice(0, 100), position: item.position.trim().slice(0, 150) };
    if (!members.some(m => m.name === member.name)) members.push(member);
  }
  return members;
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
