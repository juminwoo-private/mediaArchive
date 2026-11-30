import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { newFollowedStages } from "@/lib/artist-follow";
import { getThumbnailSrc } from "@/lib/media-url";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const value = new URL(request.url).searchParams.get("since");
  const since = new Date(Number(value));
  if (!value || !/^\d+$/.test(value) || !Number.isFinite(since.getTime()) || since.getTime() > Date.now()) {
    return NextResponse.json({ error: "방문 시각을 확인할 수 없습니다." }, { status: 400 });
  }
  const artists = await newFollowedStages(user, since);
  return NextResponse.json(artists.map(artist => ({
    id: artist.id,
    name: artist.name,
    count: artist._count.medias,
    videos: artist.medias.map(video => ({
      id: video.id, title: video.title, thumbnail: getThumbnailSrc(video.id, video.thumbnailPath),
    })),
  })), { headers: { "Cache-Control": "private, no-store" } });
}
