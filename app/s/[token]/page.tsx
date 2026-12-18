import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getSessionUser } from "@/lib/api-auth";
import { registrationAllowed } from "@/lib/auth-policy";
import { getExternalPlaybackInfo } from "@/lib/external-media";
import { formatDuration, formatMediaDate } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { playbackFileState } from "@/lib/playback-file";
import { loadShareRelatedVideos, resolveActiveShareLink } from "@/lib/share-links";
import { publicShareOrigin } from "@/lib/share-url";
import { getWatchLaterIds } from "@/lib/watch-shelf";
import ExternalMediaPlayer from "@/components/ExternalMediaPlayer";
import Icon from "@/components/Icon";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import ShareWatchLaterAction from "@/components/ShareWatchLaterAction";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ t?: string; saveLater?: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const resolved = await resolveActiveShareLink(token);
  // 만료·해제·숨김·삭제된 링크에는 제목·가수명·썸네일을 일절 남기지 않는다.
  if (!resolved) {
    return { title: "공유 링크를 사용할 수 없음", robots: { index: false, follow: false } };
  }
  const { media } = resolved;
  const requestHeaders = await headers();
  const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host"))?.split(",")[0].trim();
  const protocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim() === "https" ? "https" : "http";
  const origin = publicShareOrigin() ?? (host && /^[a-z0-9.:[\]-]+$/i.test(host) ? `${protocol}://${host}` : undefined);
  let metadataBase: URL | undefined;
  try { if (origin) metadataBase = new URL(origin); } catch {}
  const thumb = `/api/stream?id=${encodeURIComponent(media.id)}&type=thumb&share=${encodeURIComponent(token)}`;
  const description = media.person?.name ? `${media.person.name} · 미디어 아카이브 공유 영상` : "미디어 아카이브 공유 영상";
  return {
    title: media.title,
    metadataBase,
    openGraph: {
      title: media.title,
      description,
      images: [{ url: thumb }],
    },
    robots: { index: false, follow: false },
  };
}

export default async function ManagedSharePage({ params, searchParams }: PageProps) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const resolved = await resolveActiveShareLink(token);

  if (!resolved) {
    return (
      <section className={styles.unavailable} aria-label="공유 링크 안내">
        <div className={styles.unavailableIcon} aria-hidden="true">
          <Icon name="lock" size={28} />
        </div>
        <h1>공유 링크를 사용할 수 없습니다</h1>
        <p>만료되었거나 해제된 링크이거나, 현재 열람할 수 없는 영상입니다.</p>
        <div className={styles.unavailableActions}>
          <Link href="/" className="btn btn-primary">홈으로 이동</Link>
          <Link href="/login" className="btn btn-secondary">로그인</Link>
        </div>
      </section>
    );
  }

  const { record, media } = resolved;
  const requestedTime = typeof query.t === "string" && /^\d+(?:\.\d+)?$/.test(query.t) ? Math.floor(Number(query.t)) : NaN;
  const startSec = Number.isFinite(requestedTime) && requestedTime >= 0 ? requestedTime : record.startSec;

  const [user, regOpen, relatedVideos, fileState] = await Promise.all([
    getSessionUser(),
    registrationAllowed(),
    loadShareRelatedVideos(media, record.allowRelated),
    media.filePath?.trim() ? playbackFileState(media.filePath) : Promise.resolve("link"),
  ]);

  const watchLaterIds = user ? await getWatchLaterIds(user.id) : [];
  const initialSaved = watchLaterIds.includes(media.id);
  const fileExists = fileState === "available";
  const externalInfo = !fileExists ? getExternalPlaybackInfo(media.sourceUrl) : null;
  const shareParam = `share=${encodeURIComponent(token)}`;
  const streamQuery = `id=${encodeURIComponent(media.id)}&${shareParam}`;
  const posterUrl = `/api/stream?${streamQuery}&type=thumb`;
  const directVideoSrc = fileExists
    ? `/api/stream?${streamQuery}&type=video${startSec > 0 ? `#t=${startSec}` : ""}`
    : externalInfo?.kind === "direct-video"
      ? `${externalInfo.url}${startSec > 0 ? `#t=${startSec}` : ""}`
      : null;
  const durationLabel = formatDuration(media.durationSec);
  const recordedLabel = formatMediaDate(media.recordedAt);

  return (
    <div className={styles.page}>
      <div className={styles.playerWrap}>
        {directVideoSrc ? (
          <video
            className={styles.video}
            src={directVideoSrc}
            poster={posterUrl}
            controls
            playsInline
            preload="metadata"
          />
        ) : externalInfo && externalInfo.kind !== "direct-video" ? (
          <ExternalMediaPlayer
            mediaId={media.id}
            title={media.title}
            autoPlay={false}
            poster={getThumbnailSrc(media.id, media.thumbnailPath) ?? undefined}
            durationSec={media.durationSec}
            trackProgress={false}
            canEditLyrics={false}
            canEditMarkers={false}
            canUpgrade={false}
            startAt={startSec > 0 ? startSec : undefined}
            playback={externalInfo}
          />
        ) : (
          <div className={styles.unavailable}>
            <p>재생할 수 있는 영상 소스가 없습니다.</p>
          </div>
        )}
      </div>

      <section className={`card card-body ${styles.infoCard}`} aria-label="공유된 영상 정보">
        <div className={styles.infoHead}>
          <div>
            {media.person?.name && <span className={styles.artist}>{media.person.name}</span>}
            <h1 className={styles.title}>{media.title}</h1>
            <p className={styles.meta}>
              {[recordedLabel, durationLabel, startSec > 0 ? `${formatDuration(startSec)}부터 시작` : ""].filter(Boolean).join(" · ") || "공유된 장면"}
            </p>
          </div>
          <div className={styles.actions}>
            <ShareWatchLaterAction
              mediaId={media.id}
              token={token}
              startSec={startSec}
              initialSaved={initialSaved}
              registrationOpen={regOpen}
              autoSaveLater={query.saveLater === "1"}
            />
            {user && (
              <Link href={`/play/${encodeURIComponent(media.id)}${startSec > 0 ? `?t=${startSec}` : ""}`} className="btn btn-secondary">
                보관함에서 재생
              </Link>
            )}
          </div>
        </div>
        <p className={styles.notice}>
          이 공유 링크는 발급된 단일 영상의 열람만 허용하며, 다른 비공개 보관함 영상에는 접근할 수 없습니다.
        </p>
      </section>

      {record.allowRelated && relatedVideos.length > 0 && (
        <section className={`card card-body ${styles.relatedCard}`} aria-label="함께 볼 만한 공개 영상">
          <h2>관련 영상</h2>
          <ul className={styles.relatedList}>
            {relatedVideos.map(item => {
              const thumb = getThumbnailSrc(item.media.id, item.media.thumbnailPath);
              const targetHref = user
                ? `/play/${encodeURIComponent(item.media.id)}`
                : `/login?${new URLSearchParams({ next: `/play/${item.media.id}` })}`;
              return (
                <li key={item.media.id}>
                  <Link href={targetHref} className={styles.relatedLink}>
                    <span className={styles.relatedThumb}>
                      {thumb ? (
                        <ResponsiveThumbnail src={thumb} alt="" sizes="120px" />
                      ) : (
                        <Icon name="film" size={18} />
                      )}
                    </span>
                    <span className={styles.relatedBody}>
                      <span className={styles.relatedBadge}>{item.label}</span>
                      <strong>{item.media.title}</strong>
                      {[item.showLabel, item.dateLabel].filter(Boolean).length > 0 && (
                        <small>{[item.showLabel, item.dateLabel].filter(Boolean).join(" · ")}</small>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
