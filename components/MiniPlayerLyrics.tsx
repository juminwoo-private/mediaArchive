import type { LyricCue } from "@/lib/lyrics";

/** Keep the current lyric outside the video's native control overlay. */
export default function MiniPlayerLyrics({ cue }: { cue?: LyricCue | null }) {
  return <section className="mini-player-lyrics" aria-label="현재 재생 가사" tabIndex={0}>
    {cue?.text && cue.estimated && <span className="mini-player-lyrics-label">추정 시간</span>}
    <p>{cue?.text ?? ""}</p>
  </section>;
}
