import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { MindmapMediaItem } from "@/lib/mindmap-layout";

export const MAX_MINDMAP_ITEMS = 240;

export async function queryMindmapItems({
  where, orderBy, take,
}: {
  where: Prisma.MediaWhereInput;
  orderBy: Prisma.MediaOrderByWithRelationInput[];
  take?: number;
}): Promise<MindmapMediaItem[]> {
  const rows = await prisma.media.findMany({
    where,
    orderBy,
    take,
    select: {
      id: true,
      title: true,
      memo: true,
      thumbnailPath: true,
      durationSec: true,
      height: true,
      viewCount: true,
      person: { select: { id: true, name: true, profileImage: true } },
      tags: { select: { tag: { select: { name: true } } } },
    },
  });
  return rows.map(row => ({ ...row, tags: row.tags.map(t => t.tag.name) }));
}
