import { NextResponse } from "next/server";
import { getSessionUser, isAdmin, unauthorized } from "@/lib/api-auth";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import { koreanDay, showGroups, showIds } from "@/lib/person-collection-shared";
import { prisma } from "@/lib/prisma";
import { buildStageCollectionReport } from "@/lib/stage-collection-report";
import { stageSong, stageSongSelection, stageWeeks, summarizeStageCollection, validStageDate } from "@/lib/stage-guide";
import { buildActiveQueueLookup, isUrlInActiveQueue } from "@/lib/stage-guide-add";
import { loadStageGuide, stagePersonFilter } from "@/lib/stage-guide-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const { searchParams } = new URL(request.url);
  const personId = searchParams.get("person")?.trim() ?? "";
  if (!personId) {
    return NextResponse.json({ error: "가수를 선택해 주세요." }, { status: 400 });
  }

  const person = await prisma.person.findUnique({
    where: { id: personId, ...stagePersonFilter },
    select: {
      id: true,
      name: true,
      profileImage: true,
      medias: {
        where: { isHidden: false, deletedAt: null, type: "VIDEO", thumbnailPath: { not: null }, NOT: { thumbnailPath: "" } },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 10,
        select: { id: true, thumbnailPath: true },
      },
    },
  });
  if (!person) {
    return NextResponse.json({ error: "인물 정보를 찾을 수 없습니다." }, { status: 404 });
  }

  const today = koreanDay();
  const rawFrom = searchParams.get("from")?.trim() ?? "";
  const rawTo = searchParams.get("to")?.trim() ?? "";
  let from = validStageDate(rawFrom, today) ? rawFrom : "";
  let to = validStageDate(rawTo, today) ? rawTo : "";
  if (from && to && from > to) [from, to] = [to, from];

  // 공개 보관함·확인 기록만 기준으로 집계하며 관리자 검토 대기·숨김 영상·계정 정보는 제외한다.
  const { appearances, videos } = await loadStageGuide({ id: person.id, name: person.name }, false);
  const requested = stageSong(searchParams.get("song") ?? "");
  const range = { from: from || undefined, to: to || undefined };
  const { options: songs, song: selectedSong } = stageSongSelection(
    appearances,
    videos.map(v => v.song),
    requested,
    range,
  );
  const activeSong = requested ? selectedSong : "";
  const weeks = stageWeeks(appearances, activeSong, range);
  const shows = showIds.filter(
    show => showGroups[0].ids.includes(show) || weeks.some(week => week.cells[show]?.length),
  );
  const admin = isAdmin(user);
  const activeJobs = weeks.length > 0
    ? await prisma.downloadJob.findMany({
        where: { status: { in: ["QUEUED", "RUNNING"] }, ...(admin ? {} : { userId: user.id }) },
        select: { url: true },
      })
    : [];
  const activeQueue = buildActiveQueueLookup(activeJobs.map(job => job.url));
  const summary = summarizeStageCollection(weeks, shows, url => isUrlInActiveQueue(url, activeQueue));

  const fallbackThumb = person.medias
    .map(m => getThumbnailSrc(m.id, m.thumbnailPath))
    .find(src => Boolean(src && src.startsWith("/"))) ?? null;
  const coverUrl = personImageSrc(person) ?? fallbackThumb;
  const report = buildStageCollectionReport({
    artistName: person.name,
    song: activeSong,
    from: from || undefined,
    to: to || undefined,
    generatedDate: today.replaceAll("-", "."),
    coverUrl,
    summary,
  });

  return NextResponse.json({ songs, selectedSong: activeSong, report }, { headers: { "Cache-Control": "private, no-store" } });
}
