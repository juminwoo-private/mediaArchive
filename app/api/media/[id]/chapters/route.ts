import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getMarkers, MAX_CHAPTERS_PER_MEDIA, CHAPTER_LABEL_MAX, markChaptersManuallyEdited, saveChapters, type ChapterInput } from "@/lib/media-markers";
import { parseChapterLines } from "@/lib/chapter-parse";
import { fetchYouTubeChaptersFast } from "@/lib/external-metadata";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

function normalizeChaptersBody(raw: unknown[], durationSec?: number | null): ChapterInput[] {
  const entries: { label: string; startSec: number; explicitEnd?: number }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const startSec = Number(obj.startSec);
    if (!Number.isFinite(startSec) || startSec < 0) continue;
    const endRaw = Number(obj.endSec);
    const explicitEnd = Number.isFinite(endRaw) && endRaw > startSec ? endRaw : undefined;
    const label = String(obj.label ?? "").trim().slice(0, CHAPTER_LABEL_MAX) || `챕터 ${entries.length + 1}`;
    entries.push({ label, startSec, explicitEnd });
  }
  const sorted = entries.sort((a, b) => a.startSec - b.startSec).slice(0, MAX_CHAPTERS_PER_MEDIA);
  return sorted.map((entry, idx) => {
    const nextStart = sorted[idx + 1]?.startSec;
    const endSec = entry.explicitEnd && (!nextStart || entry.explicitEnd <= nextStart)
      ? entry.explicitEnd
      : nextStart && nextStart > entry.startSec
        ? nextStart
        : durationSec && Number.isFinite(durationSec) && durationSec > entry.startSec
          ? durationSec
          : entry.startSec + 180;
    return { label: entry.label, startSec: entry.startSec, endSec };
  });
}

/**
 * 챕터 목록을 저장/교체한다 (등록자·관리자 전용).
 * body: { text: "00:00 곡명\n..." } 또는 { chapters: [{ label, startSec, endSec? }] }
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 챕터를 수정할 수 있습니다");

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("잘못된 요청 형식입니다");

  const bodyDuration = Number((body as Record<string, unknown>).durationSec);
  const duration = Number.isFinite(bodyDuration) && bodyDuration > 0 ? bodyDuration : media.durationSec;

  let chapters: ChapterInput[];
  if (typeof (body as Record<string, unknown>).text === "string") {
    const rawText = (body as Record<string, unknown>).text as string;
    if (!rawText.trim()) {
      markChaptersManuallyEdited(id);
      await saveChapters(id, []);
      return NextResponse.json({ chapters: [] });
    }
    chapters = parseChapterLines(rawText, duration);
    if (chapters.length === 0) {
      return badRequest("타임스탬프(예: 00:00 곡명) 형식으로 한 줄에 하나씩 입력해 주세요.");
    }
  } else if (Array.isArray((body as Record<string, unknown>).chapters)) {
    chapters = normalizeChaptersBody((body as Record<string, unknown>).chapters as unknown[], duration);
  } else {
    return badRequest("챕터 텍스트 또는 목록을 전달해 주세요.");
  }

  markChaptersManuallyEdited(id);
  await saveChapters(id, chapters);
  const saved = await getMarkers(id);
  return NextResponse.json({ chapters: saved.chapters });
}

/** 원본 링크(YouTube 등)에서 챕터·설명란 타임스탬프를 다시 불러와 저장한다. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 챕터를 가져올 수 있습니다");
  if (!media.sourceUrl) return badRequest("원본 URL이 없는 영상입니다");

  const urlCheck = validateExternalMediaUrl(media.sourceUrl);
  if (!urlCheck.ok) return badRequest(urlCheck.error);

  const fetched = await fetchYouTubeChaptersFast(urlCheck.url, media.durationSec);
  if (fetched.length > 0) {
    await saveChapters(id, fetched);
    const saved = await getMarkers(id);
    return NextResponse.json({ chapters: saved.chapters, imported: saved.chapters.length });
  }

  const current = await getMarkers(id);
  return NextResponse.json({
    chapters: current.chapters,
    imported: 0,
    message: "원본 영상에서 챕터를 찾지 못했습니다. 아래에서 타임스탬프를 직접 입력해 나눌 수 있습니다.",
  });
}
