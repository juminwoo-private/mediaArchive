import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSessionUser, type SessionUser } from "@/lib/api-auth";
import { reserveDiscoveryQuota } from "@/lib/discovery-quota";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { libraryItemDbSelect, libraryOrderBy, libraryWhere, queryLibrary, toLibraryItem } from "@/lib/library-query";
import { refreshLibrarySearch } from "@/lib/library-search";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { DEFAULT_SORT, EMPTY_FILTER, parseLibraryFilter, parseSearchQuery, type LibraryFilter } from "@/lib/media-filter";
import { parseOutfitProducts, type OutfitProduct } from "@/lib/outfits-shared";
import { normalizePlaylistName } from "@/lib/playlists";
import { buildSuggestedPlaylistName, buildSummaryText, parseCurationIntent } from "@/lib/a2ui/intent-parser";
import { buildCuratorMessages, buildPlaylistUpdateMessages } from "@/lib/a2ui/builder";
import {
  CURATOR_PLAYLIST_MAX_ITEMS,
  CURATOR_SURFACE_ID,
  type CuratorEngine,
  type CuratorLookbookEntry,
  type CuratorMediaItem,
  type CuratorMode,
} from "@/lib/a2ui/schema";

export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const RATE_BUCKET_CAP = 500;
const rateState = globalThis as unknown as { __a2uiRateBuckets?: Map<string, number[]> };
const rateBuckets: Map<string, number[]> = (rateState.__a2uiRateBuckets ??= new Map<string, number[]>());

function checkRateLimit(req: Request, userId?: string | null): boolean {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "local";
  const key = userId ? `u:${userId}` : `ip:${ip}`;
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(key) ?? []).filter(ts => ts > cutoff);
  if (recent.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > RATE_BUCKET_CAP) {
    for (const [k, list] of rateBuckets) {
      if (list.every(ts => ts <= cutoff)) rateBuckets.delete(k);
    }
  }
  return true;
}

const FilterPatchSchema = z.object({
  days: z.number().finite().min(0).max(3650).optional(),
  q: z.string().max(200).optional(),
  person: z.string().max(120).optional(),
  tag: z.string().max(120).optional(),
  sort: z.string().max(40).optional(),
  fav: z.boolean().optional(),
  watched: z.string().max(20).optional(),
  res: z.string().max(20).optional(),
  source: z.string().max(20).optional(),
});

const RequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("query"),
    prompt: z.string().max(400),
    surfaceId: z.string().min(1).max(80).optional(),
    includeCreateSurface: z.boolean().optional(),
    overrideFilter: FilterPatchSchema.optional(),
  }),
  z.object({
    type: z.literal("action"),
    surfaceId: z.string().min(1).max(80).optional(),
    action: z.object({
      name: z.string().min(1).max(80),
      context: z.record(z.unknown()).optional(),
    }),
  }),
]);

function normalizeFilter(raw?: Partial<LibraryFilter> | Record<string, unknown>): LibraryFilter {
  if (!raw || typeof raw !== "object") return { ...EMPTY_FILTER };
  const record = raw as Record<string, unknown>;
  return parseLibraryFilter({
    ...(typeof record.days === "number" && record.days > 0 ? { days: String(record.days) } : {}),
    q: typeof record.q === "string" ? record.q : "",
    person: typeof record.person === "string" ? record.person : "",
    tag: typeof record.tag === "string" ? record.tag : "",
    sort: typeof record.sort === "string" ? record.sort : DEFAULT_SORT,
    fav: record.fav === true ? "1" : "",
    watched: typeof record.watched === "string" ? record.watched : "",
    res: typeof record.res === "string" ? record.res : "",
    source: typeof record.source === "string" ? record.source : "",
  });
}

async function loadFacets(user: SessionUser | null) {
  const visible = visibleMediaWhere(user);
  const [persons, tags] = await Promise.all([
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
  ]);
  const topPersons = [...new Set(
    [...persons].sort((a, b) => b._count.medias - a._count.medias || a.name.localeCompare(b.name, "ko")).map(p => p.name),
  )];
  const topTags = [...new Set(
    [...tags].sort((a, b) => b._count.medias - a._count.medias || a.name.localeCompare(b.name, "ko")).map(t => t.name),
  )];
  return { topPersons, topTags };
}

function serializeMediaItems(
  rows: Awaited<ReturnType<typeof queryLibrary>>["items"],
  userState: Awaited<ReturnType<typeof getUserMediaState>>,
  hasUser: boolean,
): CuratorMediaItem[] {
  return rows.map(item => ({
    id: item.id,
    title: item.title,
    memo: item.memo,
    userId: item.userId,
    isHidden: item.isHidden,
    isExternal: item.isExternal,
    thumbnailPath: item.thumbnailPath,
    sourceUrl: item.sourceUrl,
    createdAt: item.createdAt instanceof Date ? item.createdAt.toISOString() : String(item.createdAt),
    recordedAt: item.recordedAt instanceof Date ? item.recordedAt.toISOString() : item.recordedAt ?? null,
    viewCount: item.viewCount,
    durationSec: item.durationSec,
    width: item.width,
    height: item.height,
    isFavorite: userState.favorites.has(item.id),
    progress: progressRatio(userState.progress.get(item.id)),
    ...(hasUser && { watchState: watchState(userState.progress.get(item.id)) }),
    person: item.person,
    tags: item.tags,
    markers: item.markers,
    _count: item._count,
  }));
}

async function canUseGemini(hasUser: boolean, prompt: string): Promise<boolean> {
  if (!hasUser || !prompt.trim() || !process.env.GEMINI_API_KEY?.trim()) return false;
  try {
    await reserveDiscoveryQuota("gemini");
    return true;
  } catch {
    return false;
  }
}

async function queryLookbookBundle(user: SessionUser | null, filter: LibraryFilter) {
  await ensureOutfitSchema();
  if (parseSearchQuery(filter.q).length) await refreshLibrarySearch();

  const mediaWhere = { AND: [libraryWhere(filter, user), { type: "VIDEO" }] };
  const outfitWhere = { media: mediaWhere };

  const [total, outfitRows] = await Promise.all([
    prisma.mediaOutfit.count({ where: outfitWhere }),
    prisma.mediaOutfit.findMany({
      where: outfitWhere,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 18,
      select: {
        id: true,
        timeSec: true,
        description: true,
        products: true,
        media: { select: libraryItemDbSelect },
      },
    }),
  ]);

  if (outfitRows.length === 0) {
    return { total, entries: [] as CuratorLookbookEntry[], items: [] as CuratorMediaItem[], playlistMediaIds: [] as string[] };
  }

  const personIds = [...new Set(outfitRows.map(r => r.media.person?.id).filter((id): id is string => Boolean(id)))];
  const [samePersonPool, fallbackPool] = await Promise.all([
    personIds.length > 0
      ? prisma.media.findMany({
          where: { AND: [visibleMediaWhere(user), { personId: { in: personIds } }] },
          orderBy: [{ viewCount: "desc" }, { createdAt: "desc" }],
          select: libraryItemDbSelect,
          take: 48,
        })
      : Promise.resolve([]),
    prisma.media.findMany({
      where: visibleMediaWhere(user),
      orderBy: [{ viewCount: "desc" }, { createdAt: "desc" }],
      select: libraryItemDbSelect,
      take: 24,
    }),
  ]);

  const poolById = new Map(
    [...samePersonPool, ...fallbackPool].map(row => [row.id, toLibraryItem(row)]),
  );

  const allMediaIds = new Set<string>();
  for (const row of outfitRows) allMediaIds.add(row.media.id);
  for (const id of poolById.keys()) allMediaIds.add(id);

  const userState = await getUserMediaState(user?.id ?? null, { mediaIds: [...allMediaIds] });
  const serializedPool = serializeMediaItems([...poolById.values()], userState, Boolean(user));
  const serializedPoolMap = new Map(serializedPool.map(item => [item.id, item]));

  const serializedMainList = serializeMediaItems(
    outfitRows.map(r => toLibraryItem(r.media)),
    userState,
    Boolean(user),
  );

  const entries: CuratorLookbookEntry[] = outfitRows.map((row, idx) => {
    const mainMedia = serializedMainList[idx];
    const mainTags = new Set((mainMedia.tags ?? []).map(t => t.tag.name));
    const scoredRelated = serializedPool
      .filter(candidate => candidate.id !== mainMedia.id)
      .map(candidate => {
        let score = 0;
        if (mainMedia.person?.id && candidate.person?.id === mainMedia.person.id) score += 5;
        for (const t of candidate.tags ?? []) {
          if (mainTags.has(t.tag.name)) score += 2;
        }
        return { candidate, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.candidate.viewCount - a.candidate.viewCount)
      .slice(0, 3)
      .map(entry => serializedPoolMap.get(entry.candidate.id) ?? entry.candidate);

    let products: OutfitProduct[] = [];
    try { products = parseOutfitProducts(JSON.parse(row.products)); } catch { /* Older photos may omit JSON products. */ }

    return {
      outfitId: row.id,
      mediaId: mainMedia.id,
      timeSec: row.timeSec,
      description: row.description,
      imageUrl: `/api/media/${mainMedia.id}/outfits/${row.id}`,
      playAtHref: `/play/${mainMedia.id}?t=${Math.max(0, Math.floor(row.timeSec))}`,
      products: products.map(p => ({
        id: p.id,
        category: p.category,
        brand: p.brand,
        product: p.product,
        status: p.status,
      })),
      media: mainMedia,
      relatedMedia: scoredRelated,
    };
  });

  const uniqueItems = [...new Map(serializedMainList.map(item => [item.id, item])).values()];
  const playlistMediaIds = [
    ...new Set([
      ...entries.map(e => e.mediaId),
      ...entries.flatMap(e => e.relatedMedia.map(r => r.id)),
    ]),
  ].slice(0, CURATOR_PLAYLIST_MAX_ITEMS);

  return { total, entries, items: uniqueItems, playlistMediaIds };
}

async function executeCuratorQuery(options: {
  user: SessionUser | null;
  prompt: string;
  surfaceId: string;
  includeCreateSurface: boolean;
  explicitFilter?: LibraryFilter;
  modeOverride?: CuratorMode;
  summaryOverride?: string;
  engineOverride?: CuratorEngine;
}) {
  const facets = await loadFacets(options.user);
  let mode: CuratorMode;
  let filter: LibraryFilter;
  let summary: string;
  let engine: CuratorEngine;
  let wantsPlaylistDraft = false;
  let suggestedPlaylistName: string;

  if (options.explicitFilter) {
    mode = options.modeOverride ?? "media";
    filter = options.explicitFilter;
    engine = options.engineOverride ?? "local";
    summary = options.summaryOverride ?? buildSummaryText(filter, engine, mode);
    suggestedPlaylistName = buildSuggestedPlaylistName(filter, options.prompt, mode);
  } else {
    const allowGemini = await canUseGemini(Boolean(options.user), options.prompt);
    const intent = await parseCurationIntent(options.prompt, {
      knownPersons: facets.topPersons,
      knownTags: facets.topTags,
      allowGemini,
    });
    mode = options.modeOverride ?? intent.mode;
    filter = intent.filter;
    summary = intent.summary;
    engine = intent.engine;
    wantsPlaylistDraft = intent.wantsPlaylistDraft;
    suggestedPlaylistName = intent.suggestedPlaylistName;
  }

  if (mode === "lookbook") {
    const lookbook = await queryLookbookBundle(options.user, filter);
    const messages = buildCuratorMessages({
      surfaceId: options.surfaceId,
      includeCreateSurface: options.includeCreateSurface,
      prompt: options.prompt,
      summary,
      engine,
      mode: "lookbook",
      filter,
      total: lookbook.total,
      items: lookbook.items,
      lookbookEntries: lookbook.entries,
      playlistMediaIds: lookbook.playlistMediaIds,
      wantsPlaylistDraft,
      suggestedPlaylistName,
      topPersons: facets.topPersons,
      topTags: facets.topTags,
      isLoggedIn: Boolean(options.user),
    });

    return {
      surfaceId: options.surfaceId,
      mode: "lookbook" as const,
      engine,
      total: lookbook.total,
      filter,
      messages,
    };
  }

  const pageResult = await queryLibrary(filter, options.user, 1, 24);
  const mediaIds = pageResult.items.map(m => m.id);
  const [userState, playlistCandidates] = await Promise.all([
    getUserMediaState(options.user?.id ?? null, { mediaIds }),
    pageResult.total > mediaIds.length
      ? prisma.media.findMany({
          where: libraryWhere(filter, options.user),
          orderBy: libraryOrderBy(filter.sort),
          select: { id: true },
          take: CURATOR_PLAYLIST_MAX_ITEMS,
        })
      : Promise.resolve(pageResult.items.map(m => ({ id: m.id }))),
  ]);

  const items = serializeMediaItems(pageResult.items, userState, Boolean(options.user));
  const messages = buildCuratorMessages({
    surfaceId: options.surfaceId,
    includeCreateSurface: options.includeCreateSurface,
    prompt: options.prompt,
    summary,
    engine,
    mode: "media",
    filter,
    total: pageResult.total,
    items,
    playlistMediaIds: playlistCandidates.map(c => c.id),
    wantsPlaylistDraft,
    suggestedPlaylistName,
    topPersons: facets.topPersons,
    topTags: facets.topTags,
    isLoggedIn: Boolean(options.user),
  });

  return {
    surfaceId: options.surfaceId,
    mode: "media" as const,
    engine,
    total: pageResult.total,
    filter,
    messages,
  };
}

export async function POST(req: Request) {
  let body: z.infer<typeof RequestSchema>;
  try {
    const parsed = RequestSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "잘못된 요청 형식입니다." }, { status: 400 });
    }
    body = parsed.data;
  } catch {
    return NextResponse.json({ error: "요청 본문을 읽지 못했습니다." }, { status: 400 });
  }

  try {
    const user = await getSessionUser();
    if (!checkRateLimit(req, user?.id)) {
      return NextResponse.json({ error: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." }, { status: 429 });
    }

    const surfaceId = body.surfaceId ?? CURATOR_SURFACE_ID;

    if (body.type === "query") {
      const explicitFilter = body.overrideFilter ? normalizeFilter(body.overrideFilter) : undefined;
      const result = await executeCuratorQuery({
        user,
        prompt: body.prompt,
        surfaceId,
        includeCreateSurface: body.includeCreateSurface ?? true,
        explicitFilter,
      });
      return NextResponse.json(result);
    }

    const { name, context = {} } = body.action;

    if (name === "refine_filter") {
      const current = normalizeFilter(context.currentFilter as Record<string, unknown> | undefined);
      const patchResult = FilterPatchSchema.safeParse(context.patch ?? {});
      if (!patchResult.success) {
        return NextResponse.json({ error: "유효하지 않은 필터 조건입니다." }, { status: 400 });
      }
      const merged = normalizeFilter({
        ...current,
        ...patchResult.data,
      });
      const prompt = typeof context.prompt === "string" ? context.prompt : "";
      const nextMode: CuratorMode = context.mode === "lookbook" ? "lookbook" : "media";
      const result = await executeCuratorQuery({
        user,
        prompt,
        surfaceId,
        includeCreateSurface: false,
        explicitFilter: merged,
        modeOverride: nextMode,
        summaryOverride: `필터 재조정 완료: ${buildSummaryText(merged, "local", nextMode).replace(/^규칙 분석:\s*/, "")}`,
        engineOverride: "local",
      });
      return NextResponse.json(result);
    }

    if (name === "create_playlist") {
      const rawIds = Array.isArray(context.mediaIds)
        ? [...new Set(context.mediaIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))].slice(0, CURATOR_PLAYLIST_MAX_ITEMS)
        : [];
      const suggestedName = typeof context.name === "string" && context.name.trim()
        ? context.name.trim().slice(0, 60)
        : "AI 큐레이션 모음";

      if (!user) {
        return NextResponse.json({
          surfaceId,
          messages: buildPlaylistUpdateMessages(surfaceId, {
            status: "login_required",
            suggestedName,
            mediaIds: rawIds,
            message: "재생목록을 저장하려면 먼저 로그인해 주세요.",
          }),
        });
      }

      const normalizedName = normalizePlaylistName(context.name);
      if (!normalizedName) {
        return NextResponse.json({
          surfaceId,
          messages: buildPlaylistUpdateMessages(surfaceId, {
            status: "error",
            suggestedName,
            mediaIds: rawIds,
            message: "재생목록 이름을 입력하세요.",
          }),
        });
      }

      if (rawIds.length === 0) {
        return NextResponse.json({
          surfaceId,
          messages: buildPlaylistUpdateMessages(surfaceId, {
            status: "error",
            suggestedName: normalizedName,
            mediaIds: [],
            message: "담을 수 있는 영상이 없습니다.",
          }),
        });
      }

      // 클라이언트가 보낸 mediaId라도 현재 사용자 권한 범위(visibleMediaWhere)에 있는지 서버에서 재검증한다
      const allowedRows = await prisma.media.findMany({
        where: { id: { in: rawIds }, AND: visibleMediaWhere(user) },
        select: { id: true },
      });
      const allowedSet = new Set(allowedRows.map(r => r.id));
      const orderedValidIds = rawIds.filter(id => allowedSet.has(id));

      if (orderedValidIds.length === 0) {
        return NextResponse.json({
          surfaceId,
          messages: buildPlaylistUpdateMessages(surfaceId, {
            status: "error",
            suggestedName: normalizedName,
            mediaIds: [],
            message: "권한이 있거나 유효한 영상을 찾지 못했습니다.",
          }),
        });
      }

      const playlist = await prisma.$transaction(async tx => {
        const created = await tx.playlist.create({
          data: { name: normalizedName, userId: user.id },
        });
        await tx.playlistItem.createMany({
          data: orderedValidIds.map((mediaId, position) => ({
            playlistId: created.id,
            mediaId,
            position,
          })),
        });
        return created;
      });

      return NextResponse.json({
        surfaceId,
        messages: buildPlaylistUpdateMessages(surfaceId, {
          status: "created",
          suggestedName: playlist.name,
          mediaIds: orderedValidIds,
          createdId: playlist.id,
          createdName: playlist.name,
          addedCount: orderedValidIds.length,
          message: `"${playlist.name}" 재생목록에 ${orderedValidIds.length}편을 저장했습니다.`,
        }),
      });
    }

    return NextResponse.json({ error: "지원하지 않는 A2UI 액션입니다." }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "큐레이션 처리 중 서버 오류가 발생했습니다." }, { status: 500 });
  }
}
