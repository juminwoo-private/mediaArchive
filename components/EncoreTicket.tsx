import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";
import styles from "./EncoreTicket.module.css";

const ticketMedia = {
  id: true, title: true, memo: true, thumbnailPath: true, durationSec: true,
  person: { select: { name: true } },
  markers: { select: { label: true, startSec: true, kind: true }, orderBy: { startSec: "asc" as const } },
};

export default async function EncoreTicket({ user, featuredId }: { user: SessionUser | null; featuredId: string | null }) {
  const today = new Date();
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000;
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
  const date = (value: Date) => value.toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
  return (
    <section className={styles.ticket} aria-labelledby="encore-heading">
      <div className={styles.stub}>
        <Icon name="rotateCcw" size={22} />
        <h2 id="encore-heading">오늘의 앙코르</h2>
        <time dateTime={[today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-")}>{date(today)}</time>
      </div>
      <Link className={styles.entry} href={`/play/${media.id}?t=${scene?.startSec ?? 0}`}>
        <span className={styles.photo}>{thumb ? <Image src={thumb} fill unoptimized alt="" /> : <Icon name="film" size={26} />}</span>
        <span className={styles.copy}>
          <span className={styles.origin}>{favorite ? `${date(favorite.createdAt)}에 즐겨찾기한 영상` : "보관함에서 꺼낸 오늘의 장면"}</span>
          <strong>{[media.person?.name, title].filter(Boolean).join(" · ")}</strong>
          {scene && <span className={styles.scene}>{formatDuration(scene.startSec)} · {scene.label}</span>}
        </span>
        <span className={styles.action}><Icon name="play" size={15} />{scene ? "장면부터 보기" : "다시 보기"}</span>
      </Link>
    </section>
  );
}
