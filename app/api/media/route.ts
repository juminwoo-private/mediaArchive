import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { createMediaWithRelations, findDuplicateMedia } from "@/lib/media-db";
import { findActiveDownloadByUrl, kickQueue, type JobOptions } from "@/lib/download-queue";
import { canViewMedia, visibleMediaWhere } from "@/lib/media-visibility";
import { ALLOWED_MEDIA_QUALITIES, normalizeExternalThumbnailUrl, resolveExternalMediaUrl, validateExternalMediaUrl } from "@/lib/url-safety";
import { fallbackTitleFromUrl } from "@/lib/external-media";
import { fetchQuickLinkMetadata, fetchYouTubeChaptersFast, youtubeFallbackThumbnail } from "@/lib/external-metadata";
import { toLibraryItem } from "@/lib/library-query";
import { recordedDateError } from "@/lib/local-date";
import { getYouTubeVideoId, sameVideoUrl } from "@/lib/media-url";
import { saveChaptersIfUntouched } from "@/lib/media-markers";

export const dynamic = "force-dynamic";

const globalMediaAddLocks = globalThis as unknown as { __mediaAddLocks?: Map<string, Promise<void>> };
const mediaAddLocks = globalMediaAddLocks.__mediaAddLocks ??= new Map<string, Promise<void>>();

async function withMediaUrlLock<T>(url: string, work: () => Promise<T>): Promise<T> {
  const where = sameVideoUrl(url).where;
  const key = typeof where === "string" ? where : where.contains;
  const previous = mediaAddLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  const tail = previous.then(() => current, () => current);
  mediaAddLocks.set(key, tail);
  await previous.catch(() => {});
  try {
    return await work();
  } finally {
    release();
    if (mediaAddLocks.get(key) === tail) mediaAddLocks.delete(key);
  }
}

const cleanOptionalText = (value: unknown, maxLen: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
};

/**
 * 영상을 등록한다.
 * - saveMode === "link": 파일 다운로드 없이 링크 메타데이터만 즉시 Media로 저장한다 (filePath: "").
 * - 기본("download"): 서버 백그라운드 다운로드 대기열에 추가한다 (lib/download-queue.ts).
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const {
      url: rawUrl,
      memo,
      tagsString,
      personName,
      quality,
      recordedAt,
      subtitles,
      title,
      thumbnailUrl,
      saveMode,
      durationSec,
    } = body as Record<string, unknown>;
    const urlCheck = validateExternalMediaUrl(rawUrl);
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }
    const url = await resolveExternalMediaUrl(urlCheck.url);

    const safeQuality = typeof quality === "string" && ALLOWED_MEDIA_QUALITIES.has(quality) ? quality : "best";
    let safeThumbnailUrl: string | null = null;
    if (typeof thumbnailUrl === "string" && thumbnailUrl.trim()) {
      const normalizedThumb = normalizeExternalThumbnailUrl(thumbnailUrl);
      const thumbCheck = validateExternalMediaUrl(normalizedThumb, { httpsOnly: true });
      if (thumbCheck.ok) {
        safeThumbnailUrl = thumbCheck.url;
      } else {
        // 내부망·비허용 스킴은 차단하되, 공개 http:// 썸네일은 영상 등록을 막지 않고 썸네일만 생략한다
        const httpCheck = validateExternalMediaUrl(normalizedThumb);
        if (!httpCheck.ok) {
          return NextResponse.json({ error: httpCheck.error }, { status: 400 });
        }
      }
    }

    const safePersonName = cleanOptionalText(personName, 120);
    const safeTagsString = cleanOptionalText(tagsString, 500);
    const safeMemo = cleanOptionalText(memo, 4000);
    const safeRecordedAt = cleanOptionalText(recordedAt, 64);
    const safeTitle = cleanOptionalText(title, 300);
    const dateError = recordedDateError(safeRecordedAt);
    if (dateError) return NextResponse.json({ error: dateError }, { status: 400 });

    return await withMediaUrlLock(url, async () => {
      // Duplicate check before queueing/creating (YouTube·Bilibili는 주소 형식이 달라도 영상 ID로 비교)
      const existing = await findDuplicateMedia(url);
      if (existing) {
        return NextResponse.json(
          { error: canViewMedia(user, existing) ? `이미 등록된 링크입니다. (제목: ${existing.title})` : "이 링크는 추가할 수 없습니다." },
          { status: 409 }
        );
      }
      const pending = findActiveDownloadByUrl
        ? await findActiveDownloadByUrl(url)
        : await prisma.downloadJob.findFirst({ where: { url, status: { in: ["QUEUED", "RUNNING"] } } });
      if (pending) {
        return NextResponse.json({ error: "이미 대기열에 있는 링크입니다." }, { status: 409 });
      }

      if (saveMode === "link") {
        const videoId = getYouTubeVideoId(url);
        const parsedDuration =
          typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0
            ? Math.round(durationSec)
            : null;

        let quickMeta: Awaited<ReturnType<typeof fetchQuickLinkMetadata>> | null = null;
        if (!safeTitle || (!safeThumbnailUrl && videoId) || (!parsedDuration && videoId && process.env.YOUTUBE_API_KEY?.trim())) {
          quickMeta = await fetchQuickLinkMetadata(url);
        }

        const finalTitle = safeTitle || quickMeta?.title || fallbackTitleFromUrl(url);
        const rawThumb =
          safeThumbnailUrl ??
          quickMeta?.thumbnailUrl ??
          (videoId ? youtubeFallbackThumbnail(videoId) : null);
        let finalThumbnail: string | null = null;
        if (rawThumb) {
          const check = validateExternalMediaUrl(normalizeExternalThumbnailUrl(rawThumb), { httpsOnly: true });
          if (check.ok) finalThumbnail = check.url;
        }

        const rawRecorded = safeRecordedAt ?? quickMeta?.publishedDate ?? null;
        const validRecordedAt = recordedDateError(rawRecorded) ? null : rawRecorded;

        const finalDuration = parsedDuration ?? quickMeta?.durationSec ?? null;
        const media = await createMediaWithRelations({
          title: finalTitle,
          filePath: "",
          thumbnailPath: finalThumbnail,
          sourceUrl: url,
          memo: safeMemo ?? null,
          recordedAt: validRecordedAt,
          personName: safePersonName,
          tagsString: safeTagsString,
          userId: user.id,
          durationSec: finalDuration,
          width: null,
          height: null,
          fileSize: null,
        });

        if (quickMeta?.chapters && quickMeta.chapters.length > 0) {
          await saveChaptersIfUntouched(media.id, quickMeta.chapters).catch(() => {});
        } else if (videoId) {
          void fetchYouTubeChaptersFast(url, finalDuration)
            .then(chapters => (chapters.length > 0 ? saveChaptersIfUntouched(media.id, chapters) : undefined))
            .catch(() => {});
        }

        return NextResponse.json({ media }, { status: 201 });
      }

      const options: JobOptions = {
        personName: safePersonName,
        tagsString: safeTagsString,
        memo: safeMemo,
        recordedAt: safeRecordedAt ?? null,
        subtitles: Boolean(subtitles),
      };
      const job = await prisma.downloadJob.create({
        data: {
          url,
          quality: safeQuality,
          options: JSON.stringify(options),
          // 미리보기에서 받은 제목·썸네일로 대기열 목록을 바로 알아볼 수 있게 한다
          title: safeTitle ?? null,
          thumbnailUrl: safeThumbnailUrl,
          userId: user?.id ?? null,
        },
      });
      kickQueue();

      return NextResponse.json({ job }, { status: 202 });
    });
  } catch (error: unknown) {
    console.error("[api/media POST]", error);
    return NextResponse.json({ error: "요청을 처리하지 못했습니다." }, { status: 500 });
  }
}

export async function GET(req?: Request) {
  try {
    const user = await getSessionUser();
    const requestedLimit = req?.url ? Number(new URL(req.url).searchParams.get("limit")) : NaN;
    const take = Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(500, Math.floor(requestedLimit))
      : 200;
    const rows = await prisma.media.findMany({
      where: visibleMediaWhere(user),
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        title: true,
        type: true,
        filePath: true,
        thumbnailPath: true,
        sourceUrl: true,
        memo: true,
        recordedAt: true,
        createdAt: true,
        viewCount: true,
        isHidden: true,
        userId: true,
        durationSec: true,
        width: true,
        height: true,
        fileSize: true,
        person: { select: { id: true, name: true, profileImage: true } },
        tags: { select: { tagId: true, tag: { select: { id: true, name: true } } } },
      },
    });
    const media = rows.map(toLibraryItem);
    return NextResponse.json(media, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
  } catch (error: unknown) {
    console.error("[api/media GET]", error);
    return NextResponse.json({ error: "목록을 불러오지 못했습니다." }, { status: 500 });
  }
}
