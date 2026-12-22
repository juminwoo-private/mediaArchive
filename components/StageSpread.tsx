import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import Link from "next/link";
import Icon from "@/components/Icon";
import { featuredMusic } from "@/lib/featured-caption";
import { displayTitle, formatMediaDate } from "@/lib/format-media";
import { getThumbnailSrc, getYouTubeVideoId } from "@/lib/media-url";
import { relatedStages, songKey } from "@/lib/stage-preview";
import { highlightStart } from "@/lib/highlight";
import { stageCompareHref } from "@/lib/share-url";
import styles from "./StageSpread.module.css";

interface Stage {
  id: string;
  type: string;
  title: string;
  memo: string | null;
  sourceUrl: string | null;
  durationSec: number | null;
  thumbnailPath: string | null;
  recordedAt: Date | null;
  person: { id: string; name: string } | null;
}

function performanceLabel(item: Stage) {
  return featuredMusic(item.title, item.memo).stage || displayTitle(item.title);
}

function distinguishable(first: Stage, second: Stage) {
  const videoId = first.sourceUrl && getYouTubeVideoId(first.sourceUrl);
  if (videoId && second.sourceUrl && videoId === getYouTubeVideoId(second.sourceUrl)) return false;
  const differentCaption = performanceLabel(first) !== performanceLabel(second)
    || first.person?.name !== second.person?.name
    || formatMediaDate(first.recordedAt) !== formatMediaDate(second.recordedAt);
  return differentCaption && first.thumbnailPath !== second.thumbnailPath;
}

export default function StageSpread({ media, favorites }: { media: Stage[]; favorites: Set<string> }) {
  const today = new Date();
  const day = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000;
  const groups = new Map<string, Stage[]>();
  for (const item of media) {
    if (item.type !== "VIDEO" || !item.thumbnailPath || !item.person) continue;
    const song = featuredMusic(item.title, item.memo).song;
    if (!song) continue;
    const key = songKey(song);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const pairs: [Stage, Stage][] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ordered = group.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.id.localeCompare(b.id));
    for (const first of ordered) {
      const matches = relatedStages(first, ordered).filter(other => distinguishable(first, other));
      if (!matches.length) continue;
      pairs.push([first, matches[day % matches.length]]);
      break;
    }
  }
  if (!pairs.length) return null;
  const [first, second] = pairs[day % pairs.length];
  const song = featuredMusic(first.title, first.memo).song;
  const compare = new URLSearchParams({ stage: first.id, compare: second.id });
  return (
    <section className={styles.spread} aria-labelledby="stage-spread-title" id="stage-spread">
      <header className={styles.header}>
        <div>
          <p className={styles.kicker}>같은 곡, 다른 무대</p>
          <h2 id="stage-spread-title">{song}</h2>
        </div>
      </header>
      <div className={styles.pair}>
        {[first, second].map(item => {
          const stage = performanceLabel(item);
          const date = formatMediaDate(item.recordedAt);
          return (
            <Link key={item.id} className={styles.card} href={`/play/${item.id}`} aria-label={`${item.title} 재생`}>
              <div className={styles.frame}>
                <ResponsiveThumbnail src={getThumbnailSrc(item.id, item.thumbnailPath)!} alt="" sizes="(max-width: 600px) 60vw, 50vw" />
                <span className={styles.play}><Icon name="play" size={16} /></span>
              </div>
              <div className={styles.caption}>
                <span>{item.person?.name}{date && ` · ${date}`}</span>
                <strong>{stage}</strong>
              </div>
            </Link>
          );
        })}
      </div>
      <div className={styles.actions}>
        <Link className="btn btn-primary" href={stageCompareHref(first.id, second.id, highlightStart(first.durationSec))}>
          <Icon name="play" size={16} />두 무대 함께 보기
        </Link>
        <Link className={styles.compare} href={`/?${compare}#today-pick`}>장면 미리보기 <Icon name="chevronRight" size={16} /></Link>
      </div>
    </section>
  );
}
