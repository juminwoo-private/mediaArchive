import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { followedArtistIds } from "@/lib/artist-follow";
import { prisma } from "@/lib/prisma";
import { stagePersonFilter } from "@/lib/stage-guide-store";
import {
  WEB_PUSH_KINDS,
  getWebPushPrefs,
  getWebPushServerConfig,
  listPushSubscriptions,
  saveWebPushPrefs,
  type WebPushNewsKind,
} from "@/lib/web-push";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const config = getWebPushServerConfig();
  const [prefs, subs, followedIds] = await Promise.all([
    getWebPushPrefs(user.id),
    listPushSubscriptions(user.id),
    followedArtistIds(user.id),
  ]);

  const artists = followedIds.length
    ? await prisma.person.findMany({
        where: { id: { in: followedIds }, ...stagePersonFilter },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];

  const visibleArtistIdSet = new Set(artists.map(a => a.id));
  const activeArtistIds = prefs.artistIds.filter(id => visibleArtistIdSet.has(id));

  return NextResponse.json({
    configured: config.configured,
    publicKey: config.publicKey,
    preferences: {
      enabled: prefs.enabled,
      artistIds: activeArtistIds,
      kinds: prefs.kinds,
      lastSentDay: prefs.lastSentDay,
    },
    devices: subs.map(s => ({ id: s.id, deviceLabel: s.deviceLabel, createdAt: s.createdAt })),
    followedArtists: artists,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null) as {
    enabled?: unknown;
    artistIds?: unknown;
    kinds?: unknown;
  } | null;

  const enabled = typeof body?.enabled === "boolean" ? body.enabled : undefined;
  const followedSet = new Set(await followedArtistIds(user.id));
  const artistIds = Array.isArray(body?.artistIds)
    ? body.artistIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0 && followedSet.has(id.trim()))
    : undefined;
  const kinds = Array.isArray(body?.kinds)
    ? body.kinds.filter((k): k is WebPushNewsKind => typeof k === "string" && (WEB_PUSH_KINDS as readonly string[]).includes(k))
    : undefined;

  const saved = await saveWebPushPrefs(user.id, { enabled, artistIds, kinds });
  return NextResponse.json({
    preferences: {
      enabled: saved.enabled,
      artistIds: saved.artistIds,
      kinds: saved.kinds,
      lastSentDay: saved.lastSentDay,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
