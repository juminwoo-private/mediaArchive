import { featuredMusic } from "./featured-caption";
import { SCENE_PREVIEW_SEC } from "./highlight";
import { activeLyricIndex, parseLyrics, type LyricCue } from "./lyrics";

interface StageMedia {
  id: string;
  title: string;
  memo?: string | null;
  person?: { id: string; name: string } | null;
  sourceUrl?: string | null;
  durationSec?: number | null;
}

interface StageTiming {
  lyrics?: string | null;
  lyricsOffsetMs: number;
  markers: { label: string; startSec: number; endSec: number }[];
}

export interface StageScene {
  start: number;
  basis: "lyrics" | "marker" | "anchors" | "relative";
}

export interface StageOption {
  id: string;
  scenes: Record<number, StageScene>;
}

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export const songKey = (value: string) => normalize(value).replace(/['‘’]/g, "");
const MAX_ANCHOR_SPAN = 45;

function markerKey(label: string) {
  const key = normalize(label);
  return /^(?:킬링파트|하이라이트|초반|중반|후반|intro|outro|chapter|챕터)\s*\d*$/.test(key) ? "" : key;
}

function hasArtistPrefix(prefix: string, artist: string) {
  if (!artist) return false;
  return prefix === artist || prefix.startsWith(`${artist} `) || prefix.startsWith(`${artist}(`);
}

export function relatedStages<T extends StageMedia>(featured: StageMedia, media: T[]): T[] {
  if (!featured.person || !Number.isFinite(featured.durationSec) || featured.durationSec! < SCENE_PREVIEW_SEC) return [];
  const reference = featuredMusic(featured.title, featured.memo);
  if (!reference.song) return [];

  return media.filter(candidate => {
    if (!candidate.person || candidate.id === featured.id || !Number.isFinite(candidate.durationSec) || candidate.durationSec! < SCENE_PREVIEW_SEC) return false;
    if (candidate.sourceUrl && candidate.sourceUrl === featured.sourceUrl) return false;
    const music = featuredMusic(candidate.title, candidate.memo);
    if (!music.song || songKey(music.song) !== songKey(reference.song!)) return false;
    if (candidate.person.id === featured.person!.id) return true;

    // An individual fancam and a group performance may use different person records.
    // Only use that relationship when both titles explicitly lead with the registered artist.
    const sourcePrefix = normalize(reference.artistPrefix);
    const candidatePrefix = normalize(music.artistPrefix);
    return [featured.person!.name, candidate.person.name].map(normalize).some(artist =>
      hasArtistPrefix(sourcePrefix, artist) && hasArtistPrefix(candidatePrefix, artist),
    );
  });
}

function timedLyrics(lyrics?: string | null): LyricCue[] {
  try { return lyrics ? parseLyrics(lyrics).cues : []; }
  catch { return []; }
}

export function prepareStageTiming(timing: StageTiming) {
  const cues = timedLyrics(timing.lyrics);
  const anchors = new Map<string, number | null>();
  function addAnchor(kind: "lyric" | "marker", name: string, start: number | null) {
    if (!name) return;
    const key = `${kind}:${name}`;
    anchors.set(key, anchors.has(key) || start === null || !Number.isFinite(start) || start < 0 ? null : start);
  }
  for (const cue of cues) {
    addAnchor("lyric", normalize(cue.text), cue.estimated ? null : cue.start + timing.lyricsOffsetMs / 1000);
  }
  for (const marker of timing.markers) {
    addAnchor("marker", markerKey(marker.label), marker.endSec > marker.startSec ? marker.startSec : null);
  }
  return { ...timing, cues, anchors };
}

type PreparedTiming = ReturnType<typeof prepareStageTiming>;

function matchingLyric(start: number, source: PreparedTiming, target: PreparedTiming) {
  const index = activeLyricIndex(source.cues, start, source.lyricsOffsetMs);
  const cue = source.cues[index];
  if (!cue || cue.estimated) return;
  const offset = start - cue.start - source.lyricsOffsetMs / 1000;
  const line = normalize(cue.text);
  if (!line || offset > 5 || source.cues.filter(item => normalize(item.text) === line).length !== 1) return;
  const matches = target.cues.filter(item => normalize(item.text) === line);
  if (matches.length !== 1 || matches[0].estimated) return;
  const match = matches[0];
  const end = match.end ?? target.cues[target.cues.indexOf(match) + 1]?.start ?? Infinity;
  return match.start + Math.min(offset, Math.max(0, end - match.start - 0.1)) + target.lyricsOffsetMs / 1000;
}

function matchingMarker(start: number, source: PreparedTiming, target: PreparedTiming) {
  const matchesLabel = (marker: StageTiming["markers"][number], label: string) => normalize(marker.label) === label;
  for (const marker of source.markers) {
    if (start < marker.startSec || start >= marker.endSec) continue;
    const label = markerKey(marker.label);
    if (!label) continue;
    if (source.markers.filter(item => matchesLabel(item, label)).length !== 1) continue;
    const matches = target.markers.filter(item => matchesLabel(item, label));
    if (matches.length !== 1 || matches[0].endSec <= matches[0].startSec) continue;
    const targetMarker = matches[0];
    const fraction = (start - marker.startSec) / (marker.endSec - marker.startSec);
    return targetMarker.startSec + fraction * (targetMarker.endSec - targetMarker.startSec);
  }
}

function betweenAnchors(start: number, source: PreparedTiming, target: PreparedTiming) {
  let before: { source: number; target: number } | undefined;
  let after: typeof before;
  let ambiguousBefore = false;
  let ambiguousAfter = false;
  for (const [key, sourceStart] of source.anchors) {
    const targetStart = target.anchors.get(key);
    if (sourceStart === null || targetStart == null) continue;
    if (sourceStart < start && (!before || sourceStart > before.source)) {
      before = { source: sourceStart, target: targetStart };
      ambiguousBefore = false;
    } else if (before && sourceStart === before.source && targetStart !== before.target) {
      ambiguousBefore = true;
    }
    if (sourceStart > start && (!after || sourceStart < after.source)) {
      after = { source: sourceStart, target: targetStart };
      ambiguousAfter = false;
    } else if (after && sourceStart === after.source && targetStart !== after.target) {
      ambiguousAfter = true;
    }
  }
  if (!before || !after || ambiguousBefore || ambiguousAfter) return;
  const span = after.source - before.source;
  const targetSpan = after.target - before.target;
  const ratio = targetSpan / span;
  // Order changes and abrupt tempo differences can indicate a cut between the anchors.
  if (span > MAX_ANCHOR_SPAN || targetSpan > MAX_ANCHOR_SPAN || ratio < 0.8 || ratio > 1.25) return;
  return before.target + (start - before.source) * ratio;
}

export function correspondingStageScene(start: number, sourceDuration: number, targetDuration: number, source?: PreparedTiming, target?: PreparedTiming): StageScene {
  const bound = (seconds: number) => Math.max(0, Math.min(targetDuration - SCENE_PREVIEW_SEC, seconds));
  if (source && target) {
    const lyrics = matchingLyric(start, source, target);
    if (lyrics !== undefined && lyrics >= 0 && lyrics <= targetDuration - SCENE_PREVIEW_SEC) return { start: lyrics, basis: "lyrics" };
    const marker = matchingMarker(start, source, target);
    if (marker !== undefined && marker >= 0 && marker <= targetDuration - SCENE_PREVIEW_SEC) return { start: marker, basis: "marker" };
    const between = betweenAnchors(start, source, target);
    if (between !== undefined && between >= 0 && between <= targetDuration - SCENE_PREVIEW_SEC) return { start: between, basis: "anchors" };
  }
  return { start: bound(Math.round(start / sourceDuration * targetDuration)), basis: "relative" };
}
