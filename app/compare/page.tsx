import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getMarkers } from "@/lib/media-markers";
import { getThumbnailSrc } from "@/lib/media-url";
import { hasLowQualityAsync } from "@/lib/media-transcode";
import StageSplitCompare from "@/components/StageSplitCompare";

export const dynamic = "force-dynamic";
export const metadata = { title: "싱크 스플릿 무대 비교" };

export default async function ComparePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const leftId = typeof params.stage === "string" ? params.stage : "";
  const rightId = typeof params.compare === "string" ? params.compare : "";
  if (!leftId || !rightId || leftId === rightId) notFound();
  const user = await getSessionUser();
  const rows = await prisma.media.findMany({
    where: { id: { in: [leftId, rightId] }, type: "VIDEO", NOT: { filePath: "" }, AND: visibleMediaWhere(user) },
    select: { id: true, title: true, lyrics: true, lyricsOffsetMs: true, thumbnailPath: true, filePath: true, width: true, height: true },
  });
  const left = rows.find(item => item.id === leftId);
  const right = rows.find(item => item.id === rightId);
  if (!left || !right) notFound();
  const stages = await Promise.all([left, right].map(async item => ({
    id: item.id, title: item.title, poster: getThumbnailSrc(item.id, item.thumbnailPath) ?? undefined,
    lowQualityReady: await hasLowQualityAsync(item.filePath),
    portrait: Boolean(item.width && item.height && item.height > item.width),
    timing: { lyrics: item.lyrics, lyricsOffsetMs: item.lyricsOffsetMs, markers: (await getMarkers(item.id)).segments },
  })));
  const requested = typeof params.t === "string" ? Number(params.t) : 0;
  return <div className="container" style={{ paddingBlock: "2rem" }}>
    <Link href="/discover/archive#stage-spread" className="btn btn-secondary">보관함 탐색으로</Link>
    <StageSplitCompare key={`${left.id}:${right.id}:${requested}`} stages={[stages[0], stages[1]]} startAt={Number.isFinite(requested) ? Math.max(0, requested) : 0} />
  </div>;
}
