import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { ChartData } from "@/lib/music-charts";
import { prisma } from "@/lib/prisma";

const additionalAliases = new Map([
  ["aespa", ["에스파"]],
  ["blackpink", ["블랙핑크"]],
  ["day6", ["데이식스"]],
  ["exo", ["엑소"]],
  ["ikon", ["아이콘"]],
  ["nct127", ["엔시티127"]],
  ["nctdream", ["엔시티드림"]],
  ["newjeans", ["뉴진스"]],
  ["nmixx", ["엔믹스"]],
  ["plave", ["플레이브"]],
  ["twice", ["트와이스"]],
  ["방탄소년단", ["bts"]],
  ["세븐틴", ["seventeen"]],
]);

const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function bilingualNames(name: string) {
  const pair = name.match(/^([^(),]+)\(([^(),]+)\)$/);
  if (!pair || /워너비/.test(pair[1]) || /[가-힣]/.test(pair[1]) === /[가-힣]/.test(pair[2])) return null;
  return [nameKey(pair[1]), nameKey(pair[2])];
}

export function matchChartPeople(data: ChartData, people: { id: string; name: string }[]) {
  const names = new Map<string, Set<string>>();
  for (const person of people) {
    const pair = bilingualNames(person.name);
    const keys = [nameKey(person.name), ...(pair ? [pair.sort().join("\n")] : [])];
    for (const key of keys) {
      if (!names.has(key)) names.set(key, new Set());
      names.get(key)!.add(person.id);
    }
  }

  const matches = new Map<string, string>();
  const credits = new Set([...data.week, ...data.month].map(row => row.artist));
  for (const artist of credits) {
    const key = nameKey(artist);
    const pair = bilingualNames(artist);
    const keys = new Set([key, ...(additionalAliases.get(key) ?? []), ...(pair ?? [])]);
    if (pair) keys.add(pair.sort().join("\n"));
    const candidates = new Set([...keys].flatMap(name => [...(names.get(name) ?? [])]));
    if (candidates.size === 1) matches.set(artist, [...candidates][0]);
  }
  return Object.fromEntries(matches);
}

export async function chartPersonMatches(data: ChartData, user: SessionUser) {
  const people = await prisma.person.findMany({
    where: { medias: { some: visibleMediaWhere(user) } },
    select: { id: true, name: true },
  });
  return matchChartPeople(data, people);
}

export function personChartHref(data: ChartData, matches: Record<string, string>, personId: string) {
  for (const view of ["week", "month"] as const) {
    const row = data[view].findLast(entry => matches[entry.artist] === personId);
    if (row) return `/discover/charts?${new URLSearchParams({ view, date: row.date })}`;
  }
  return null;
}
