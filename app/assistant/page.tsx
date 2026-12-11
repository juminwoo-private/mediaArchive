import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { visibleMediaWhere } from "@/lib/media-visibility";
import AssistantWorkspace from "@/components/AssistantWorkspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AI 큐레이터" };

export default async function AssistantPage() {
  const [user] = await Promise.all([getSessionUser(), ensureOutfitSchema()]);
  const visible = visibleMediaWhere(user);

  const [persons, tags, outfitCount] = await Promise.all([
    prisma.person.findMany({
      where: { medias: { some: visible } },
      select: { name: true, _count: { select: { medias: { where: visible } } } },
      orderBy: { name: "asc" },
    }),
    prisma.tag.findMany({
      where: { medias: { some: { media: visible } } },
      select: { name: true, _count: { select: { medias: { where: { media: visible } } } } },
      orderBy: { name: "asc" },
    }),
    prisma.mediaOutfit.count({ where: { media: { AND: [visible, { type: "VIDEO" }] } } }),
  ]);

  const topPerson = [...persons].sort((a, b) => b._count.medias - a._count.medias)[0]?.name;
  const topTag = [...tags].sort((a, b) => b._count.medias - a._count.medias)[0]?.name;

  const lookbookExample = outfitCount > 0
    ? "무대 룩북과 관련 영상을 묶어서 보여줄래 ?"
    : topPerson ? `${topPerson} 4K 영상 모아줘` : "4K 고화질 영상 찾아줘";

  const examples = user
    ? [
        lookbookExample,
        topPerson ? `${topPerson} 인기순으로 모아줘` : "조회수 높은 인기 영상 모아줘",
        topTag ? `#${topTag} 영상 4K로 찾아줘` : "4K 고화질 영상 찾아줘",
        "아직 안 본 영상 최신순으로 보여줘",
      ]
    : [
        lookbookExample,
        topPerson ? `${topPerson} 인기순으로 모아줘` : "조회수 높은 인기 영상 모아줘",
        topTag ? `#${topTag} 영상 4K로 찾아줘` : "최근 7일 영상 최신순으로 보여줘",
        "링크 전용 영상 인기순으로 모아줘",
      ];

  const geminiLimit = Number(process.env.GEMINI_FREE_DAILY_LIMIT?.trim() ?? "0");
  const geminiConfigured = Boolean(user && process.env.GEMINI_API_KEY?.trim() && Number.isSafeInteger(geminiLimit) && geminiLimit > 0);
  const sessionKey = user ? `${user.id}:${user.secretMode ? "1" : "0"}` : "guest";

  return (
    <AssistantWorkspace
      examples={examples}
      geminiConfigured={geminiConfigured}
      isLoggedIn={Boolean(user)}
      sessionKey={sessionKey}
    />
  );
}
