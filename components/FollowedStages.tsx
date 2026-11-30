"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useNewSince } from "@/lib/use-new-since";

interface ArtistStages {
  id: string;
  name: string;
  count: number;
  videos: { id: string; title: string; thumbnail: string | null }[];
}

export default function FollowedStages({ userId }: { userId: string }) {
  const since = useNewSince(userId);
  const [result, setResult] = useState<{ since: number; artists: ArtistStages[] }>();

  useEffect(() => {
    if (since === null) return;
    const controller = new AbortController();
    fetch(`/api/followed-artists?since=${since}`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : [])
      .then(artists => { if (!controller.signal.aborted) setResult({ since, artists }); })
      .catch(() => {});
    return () => controller.abort();
  }, [since]);

  if (!result?.artists.length || result.since !== since) return null;
  return <section className="card card-body followed-stages" aria-labelledby="followed-stages-title">
    <h2 className="section-title" id="followed-stages-title"><Icon name="bell" size={18} />관심 가수의 새 무대</h2>
    <p>지난 방문 이후 추가된 영상</p>
    {result.artists.map(artist => <div key={artist.id} className="followed-stages-group">
      <h3><Link href={`/persons/${encodeURIComponent(artist.id)}`}>{artist.name} · 새 무대 {artist.count}개<Icon name="chevronRight" size={16} /></Link></h3>
      <ul>{artist.videos.map(video => <li key={video.id}>
        <Link href={`/play/${encodeURIComponent(video.id)}`}>
          <span className="followed-stage-image">{video.thumbnail
            ? <Image fill unoptimized src={video.thumbnail} alt="" />
            : <Icon name="play" size={18} />}</span>
          <span>{video.title}</span>
        </Link>
      </li>)}</ul>
    </div>)}
  </section>;
}
