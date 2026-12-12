import { archiveDay } from "@/lib/home-feed";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getThumbnailSrc } from "@/lib/media-url";
import { readChartData } from "@/lib/music-charts";
import type { SessionUser } from "@/lib/api-auth";

export interface HomeMemory {
  id: string;
  title: string;
  person: string | null;
  cover: string | null;
  date: string;
  yearsAgo: number;
  kind: "recorded" | "watched";
  chartMonth: string | null;
}

export async function getHomeMemories(user: SessionUser | null, now: Date): Promise<HomeMemory[]> {
  const [year, month, day] = archiveDay(now).split("-").map(Number);
  const anniversaryRanges = [];
  for (let pastYear = year - 1; pastYear >= 1980; pastYear--) {
    const midnight = Date.UTC(pastYear, month - 1, day);
    if (new Date(midnight).getUTCDate() !== day) continue;
    const start = midnight - 9 * 3_600_000;
    anniversaryRanges.push({ gte: new Date(start), lt: new Date(start + 86_400_000) });
  }
  if (!anniversaryRanges.length) return [];
  const select = { id: true, title: true, thumbnailPath: true, person: { select: { name: true } } } as const;
  const visible = visibleMediaWhere(user);
  const [recorded, watched] = await Promise.all([
    prisma.media.findMany({
      where: { AND: [visible, { OR: anniversaryRanges.map(recordedAt => ({ recordedAt })) }] },
      orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
      select: { ...select, recordedAt: true },
      take: 24,
    }),
    user ? prisma.watchProgress.findMany({
      where: {
        userId: user.id,
        media: visible,
        AND: [
          { OR: anniversaryRanges.map(updatedAt => ({ updatedAt })) },
          { OR: [{ completed: true }, { position: { gte: 15 } }] },
        ],
      },
      orderBy: [{ updatedAt: "desc" }, { mediaId: "asc" }],
      select: { updatedAt: true, media: { select } },
      take: 24,
    }) : Promise.resolve([]),
  ]);
  const entries = [
    ...watched.map(entry => ({ media: entry.media, date: entry.updatedAt, kind: "watched" as const })),
    ...recorded.flatMap(media => media.recordedAt ? [{ media, date: media.recordedAt, kind: "recorded" as const }] : []),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());
  if (!entries.length) return [];
  const chart = await readChartData();
  const chartMonths = new Set(chart.month.map(row => row.date));
  const seen = new Set<string>();
  return entries.flatMap(({ media, date: timestamp, kind }) => {
    if (seen.has(media.id)) return [];
    seen.add(media.id);
    const date = archiveDay(timestamp);
    const monthKey = date.slice(0, 7);
    return [{
      id: media.id,
      title: media.title,
      person: media.person?.name ?? null,
      cover: getThumbnailSrc(media.id, media.thumbnailPath),
      date,
      yearsAgo: year - Number(date.slice(0, 4)),
      kind,
      chartMonth: chartMonths.has(monthKey) ? monthKey : null,
    }];
  }).slice(0, 24);
}
