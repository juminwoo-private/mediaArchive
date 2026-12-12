import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import styles from "./page.module.css";

// 공유용 "영상만 보기" 화면: 메뉴·목록 없이 영상과 제목만. 로그인 없이 열리므로 비밀 영상은 보여 주지 않는다
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> };

const findSharedVideo = (id: string) =>
  prisma.media.findFirst({ where: { id, filePath: { not: "" }, AND: visibleMediaWhere(null) }, select: { id: true, title: true } });

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const media = await findSharedVideo((await params).id);
  return { title: media?.title ?? "영상" };
}

export default async function SharedVideoPage({ params, searchParams }: Props) {
  const [{ id }, { t }] = await Promise.all([params, searchParams]);
  const media = await findSharedVideo(id);
  if (!media) notFound();
  const start = Math.max(0, Math.floor(Number(t) || 0));
  const query = `id=${encodeURIComponent(media.id)}`;
  return (
    <div className={styles.page} data-shared-view="true">
      <video className={styles.video} src={`/api/stream?${query}&type=video${start ? `#t=${start}` : ""}`}
        poster={`/api/stream?${query}&type=thumb`} controls playsInline preload="metadata" />
      <h1 className={styles.title}>{media.title}</h1>
    </div>
  );
}
