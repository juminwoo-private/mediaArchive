import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { followedArtistIds } from "@/lib/artist-follow";
import { getArtistOnboardingState, setArtistOnboardingState } from "@/lib/artist-onboarding";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const visible = visibleMediaWhere(user);
  const [persons, followedIds, record] = await Promise.all([
    prisma.person.findMany({
      where: { medias: { some: visible } },
      select: {
        id: true,
        name: true,
        profileImage: true,
        _count: { select: { medias: { where: visible } } },
        medias: {
          where: { AND: [visible, { thumbnailPath: { not: null } }, { thumbnailPath: { not: "" } }] },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take: 1,
          select: { id: true, thumbnailPath: true },
        },
      },
      orderBy: { name: "asc" },
    }),
    followedArtistIds(user.id),
    getArtistOnboardingState(user.id),
  ]);

  return NextResponse.json({
    status: record?.status ?? "pending",
    followedIds,
    artists: persons.map(p => ({
      id: p.id,
      name: p.name,
      count: p._count.medias,
      photo: personImageSrc(p),
      thumbnail: p.medias[0] ? getThumbnailSrc(p.medias[0].id, p.medias[0].thumbnailPath) : null,
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await request.json().catch(() => null) as { action?: unknown } | null;
  const action = body?.action;
  if (action !== "complete" && action !== "skip") {
    return NextResponse.json({ error: "요청을 확인할 수 없습니다." }, { status: 400 });
  }
  const status = action === "complete" ? "completed" : "skipped";
  const saved = await setArtistOnboardingState(user.id, status);
  return NextResponse.json({ ok: true, status: saved.status }, { headers: { "Cache-Control": "private, no-store" } });
}
