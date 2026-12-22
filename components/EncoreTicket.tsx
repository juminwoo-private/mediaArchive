import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import Link from "next/link";
import Icon from "@/components/Icon";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";
import { archiveDay } from "@/lib/home-feed";
import styles from "./EncoreTicket.module.css";

const ticketMedia = {
  id: true, title: true, memo: true, thumbnailPath: true, durationSec: true,
  person: { select: { name: true } },
  markers: { select: { label: true, startSec: true, kind: true }, orderBy: { startSec: "asc" as const } },
};

export default async function EncoreTicket({ user, featuredId }: { user: SessionUser | null; featuredId: string | null }) {
  const today = archiveDay(new Date());
  const midnight = new Date(today + "T00:00:00+09:00");
  const day = Date.parse(today) / 86_400_000;
  const visible = { AND: [visibleMediaWhere(user), ...(featuredId ? [{ id: { not: featuredId } }] : [])] };
  const favoriteWhere = { userId: user?.id, createdAt: { lt: midnight }, media: visible };
  const count = user ? await prisma.favorite.count({ where: favoriteWhere }) : 0;
  const favorite = count ? await prisma.favorite.findFirst({
    where: favoriteWhere, orderBy: { mediaId: "asc" }, skip: day % count,
    select: { createdAt: true, media: { select: ticketMedia } },
  }) : null;
  let media = favorite?.media;
  if (!media) {
    const where = { ...visible, markers: { some: { label: { not: "" }, startSec: { gte: 0 } } } };
    const total = await prisma.media.count({ where });
    if (!total) return null;
    media = await prisma.media.findFirst({
      where, orderBy: { id: "asc" }, skip: day % total, select: ticketMedia,
    }) ?? undefined;
  }
  if (!media) return null;
  const markers = media.markers.filter(m => m.label.trim() && m.startSec >= 0 && (!media.durationSec || m.startSec < media.durationSec));
  const segments = markers.filter(m => m.kind === "segment");
  const scenes = segments.length ? segments : markers;
  const scene = scenes.length ? scenes[day % scenes.length] : null;
  if (!favorite && !scene) return null;
  const title = featuredMusic(media.title, media.memo).song || displayTitle(media.title);
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const caption = [media.person?.name, title].filter(Boolean).join(" · ");
  const origin = favorite
    ? favorite.createdAt.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" }) + " 즐겨찾기"
    : "보관함에서 고른 장면";
  const cue = scene ? [formatDuration(scene.startSec), scene.label].join(" · ") : "";
  return (
    <Link data-encore-ticket className={styles.ticket} href={`/play/${media.id}?t=${scene?.startSec ?? 0}`}
      title={[origin, caption, cue].filter(Boolean).join(" · ")}>
      <span className={styles.stub}><Icon name="rotateCcw" size={16} />오늘의 앙코르</span>
      {thumb && <span className={styles.photo}><ResponsiveThumbnail src={thumb} alt="" sizes="64px" /></span>}
      <span className={styles.copy}>
        <strong>{caption}</strong>
        {cue && <span className={styles.scene}>{cue}</span>}
      </span>
      <span className={styles.action}><Icon name="play" size={14} /><span>{scene ? "장면부터 보기" : "다시 보기"}</span></span>
    </Link>
  );
}
