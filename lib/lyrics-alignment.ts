import { MAX_LYRICS_LENGTH, lyricsToVtt, parseLyrics } from "@/lib/lyrics";

export interface RecognizedWord { start: number; end: number; text: string; }
export interface LyricsAlignment { lyrics: string; matchedLines: number; totalLines: number; unmatchedLines: string[]; estimatedLines?: string[]; omittedLines?: string[]; referenceFit?: ReferenceFit; }
interface AlignedLine { index: number; start: number; end: number; estimated?: boolean; }
interface ReferenceFit { anchorCount: number; offsetSeconds: number; speed: number; }
interface ReferenceCue { index: number; start: number; end?: number; }
interface AlignmentDetails { reference?: ReferenceCue[]; omitted?: number[]; fit?: ReferenceFit; }
export interface LyricsRetryRange { start: number; end: number; fromLine: number; toLine: number; text: string; }
export class LyricsMatchError extends Error {}
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function lyricsSource(raw: string) {
  const parsed = parseLyrics(raw);
  // 미대조 줄도 VTT의 표시되지 않는 NOTE에 원문으로 보존해 재분석·백업 시 잃지 않는다.
  let original = parsed.cues.length ? parsed.cues.map(cue => cue.text).join("\n") : parsed.text;
  const sourceNote = parsed.format === "vtt" ? parsed.text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_SOURCE\n([^\n]+)/) : null;
  if (sourceNote) {
    try { const value: unknown = JSON.parse(sourceNote[1]); if (typeof value === "string" && value.length <= MAX_LYRICS_LENGTH) original = value; } catch {}
  }
  const lines = original.split("\n")
    .map(text => text.trim()).filter(text => text && !/^\[[^\]]+\]$/.test(text) && normalize(text));
  let reference: ReferenceCue[] = [];
  const referenceNote = parsed.text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_REFERENCE\n([^\n]+)/);
  if (referenceNote) {
    try {
      const value: ReferenceCue[] = JSON.parse(referenceNote[1]);
      if (Array.isArray(value) && value.length === lines.length && value.every((cue, index) => cue?.index === index && Number.isFinite(cue.start) && cue.start >= 0 && cue.start < 86400 && (!index || cue.start > value[index - 1].start)
        && (cue.end === undefined || (Number.isFinite(cue.end) && cue.end > cue.start && cue.end < 86400)))) reference = value;
    } catch {}
  } else if (!sourceNote && parsed.format !== "plain") {
    for (const [index, cue] of parsed.cues.entries()) {
      if (!cue.text) continue;
      if (lines[reference.length] !== cue.text) { reference = []; break; }
      const end = cue.end ?? parsed.cues[index + 1]?.start;
      reference.push({ index: reference.length, start: cue.start, ...(end !== undefined ? { end } : {}) });
    }
    if (reference.length !== lines.length) reference = [];
  }
  return { original, lines, parsed, reference };
}

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };

/** 시간 가사를 실제 음성 기준점에 맞춘다. 반복 후렴만으로 우연히 맞은 보정은 허용하지 않는다. */
function fitReference(lines: string[], reference: ReferenceCue[], candidates: (AlignedLine & { score: number; coverage: number })[], duration: number) {
  const anchors = candidates.filter(line => line.score >= .12 && line.coverage >= .25);
  if (reference.length !== lines.length || anchors.length < 3) return null;
  const samples = anchors.filter((_, index) => index % Math.max(1, Math.ceil(anchors.length / 40)) === 0);
  const slopes: number[] = [];
  for (const first of samples) for (const last of samples) {
    const difference = reference[last.index].start - reference[first.index].start;
    if (difference >= Math.min(20, duration / 3)) {
      const speed = (last.start - first.start) / difference;
      if (speed >= .5 && speed <= 2) slopes.push(speed);
    }
  }
  if (!slopes.length) return null;
  let speed = median(slopes), offset = median(anchors.map(line => line.start - speed * reference[line.index].start));
  const inliers = anchors.filter(line => Math.abs(line.start - speed * reference[line.index].start - offset) <= 1);
  const unique = inliers.filter(line => lines.filter(text => normalize(text) === normalize(lines[line.index])).length === 1);
  if (inliers.length < 3 || unique.length < 2 || Math.max(...inliers.map(line => line.start)) - Math.min(...inliers.map(line => line.start)) < duration * .5) return null;
  const weight = inliers.reduce((sum, line) => sum + line.score, 0);
  const meanX = inliers.reduce((sum, line) => sum + reference[line.index].start * line.score, 0) / weight;
  const meanY = inliers.reduce((sum, line) => sum + line.start * line.score, 0) / weight;
  const variance = inliers.reduce((sum, line) => sum + line.score * (reference[line.index].start - meanX) ** 2, 0);
  if (!variance) return null;
  speed = inliers.reduce((sum, line) => sum + line.score * (reference[line.index].start - meanX) * (line.start - meanY), 0) / variance;
  offset = meanY - speed * meanX;
  if (speed < .5 || speed > 2 || inliers.some(line => Math.abs(line.start - speed * reference[line.index].start - offset) > 1)) return null;
  const aligned: AlignedLine[] = [], omitted: number[] = [];
  const interval = median(reference.slice(1).map((cue, index) => cue.start - reference[index].start));
  for (const cue of reference) {
    const start = speed * cue.start + offset;
    const end = speed * (cue.end ?? reference[cue.index + 1]?.start ?? cue.start + Math.min(5, interval)) + offset;
    if (start < -.5 || start >= duration || end <= 0) { omitted.push(cue.index); continue; }
    aligned.push({ index: cue.index, start: Math.max(0, start), end: Math.min(duration, end, speed * (reference[cue.index + 1]?.start ?? Infinity) + offset) });
  }
  if (!aligned.length || aligned.some(line => line.end <= line.start || line.end - line.start > 45)) return null;
  return { aligned, omitted, fit: { anchorCount: inliers.length, offsetSeconds: Math.round(offset * 1000) / 1000, speed: Math.round(speed * 10000) / 10000 } };
}

/** 원문을 음성에 직접 정렬한 결과. 낮은 음소 일치도와 잘못된 시간은 적용하지 않는다. */
export function preciseLyricsAlignment(raw: string, data: unknown, duration: number): LyricsAlignment {
  const { original, lines, reference } = lyricsSource(raw);
  const candidates = preciseCandidates(lines, data, duration);
  const aligned = candidates.filter(line => line.score >= .12 && line.coverage >= .25 && line.end - line.start <= 45)
    .map(line => ({ index: line.index, start: line.start, end: Math.min(duration, line.end) }));
  aligned.sort((a, b) => a.index - b.index);
  const fitted = fitReference(lines, reference, candidates, duration);
  if (fitted && (fitted.omitted.length || aligned.length / lines.length < .8)) return alignedResult(original, lines, fitted.aligned, duration, { reference, omitted: fitted.omitted, fit: fitted.fit });
  if (aligned.some((line, index) => index && line.start < aligned[index - 1].end - .001)) throw new Error("정밀 정렬 구간이 겹칩니다. 기존 가사는 유지합니다.");
  if (!aligned.length || aligned.length / lines.length < .4) throw new LyricsMatchError("현장 소음이나 잘린 구간 때문에 충분한 음성 기준점을 찾지 못했습니다. 시간 가사(LRC)를 등록하면 음성 기준점으로 라이브 시간을 보정할 수 있습니다. 기존 가사는 유지합니다.");
  return alignedResult(original, lines, aligned, duration, { reference });
}

function preciseCandidates(lines: string[], data: unknown, duration: number) {
  if (!Array.isArray(data) || data.length > lines.length) throw new Error("정밀 정렬 결과를 확인하지 못했습니다.");
  const candidates: (AlignedLine & { score: number; coverage: number })[] = [], seen = new Set<number>();
  for (const value of data) {
    const line = value as AlignedLine & { score: number; coverage: number };
    if (!line || !Number.isInteger(line.index) || line.index < 0 || line.index >= lines.length || seen.has(line.index)
      || !Number.isFinite(line.start) || !Number.isFinite(line.end) || line.start < 0 || line.end <= line.start || line.end > duration + .05
      || !Number.isFinite(line.score) || line.score < 0 || line.score > 1 || !Number.isFinite(line.coverage) || line.coverage < 0 || line.coverage > 1) throw new Error("정밀 정렬 결과의 시간과 행 정보를 확인해 주세요.");
    seen.add(line.index);
    candidates.push(line);
  }
  return candidates;
}

function alignedResult(original: string, lines: string[], aligned: AlignedLine[], duration: number, details: AlignmentDetails = {}): LyricsAlignment {
  const known = new Map(aligned.map(line => [line.index, line]));
  const cues = aligned.map(line => ({ start: line.start, end: line.end, text: lines[line.index], ...(line.estimated ? { estimated: true } : {}) }));
  const omitted = new Set(details.omitted ?? []);
  const lyrics = lyricsToVtt(cues, 0, duration) + `\nNOTE MEDIA_ARCHIVE_LYRICS_SOURCE\n${JSON.stringify(original)}\n\nNOTE MEDIA_ARCHIVE_LYRICS_ALIGNMENT\n${JSON.stringify(aligned)}\n`
    + (details.reference?.length ? `\nNOTE MEDIA_ARCHIVE_LYRICS_REFERENCE\n${JSON.stringify(details.reference)}\n` : "")
    + (details.fit ? `\nNOTE MEDIA_ARCHIVE_LYRICS_EXCERPT\n${JSON.stringify({ omitted: [...omitted], fit: details.fit })}\n` : "");
  parseLyrics(lyrics);
  const estimated = aligned.filter(line => line.estimated).map(line => lines[line.index]);
  return { lyrics, matchedLines: aligned.length - estimated.length, totalLines: lines.length, unmatchedLines: lines.filter((_, index) => !known.has(index) && !omitted.has(index)), ...(estimated.length ? { estimatedLines: estimated } : {}),
    ...(details.fit ? { omittedLines: lines.filter((_, index) => omitted.has(index)), referenceFit: details.fit } : {}) };
}

/** 저장한 원문과 행 ID로 서버 재시작 후에도 미감지 부분을 복원한다. */
function existingAlignment(raw: string) {
  const source = lyricsSource(raw), { lines, parsed } = source;
  const note = parsed.format === "vtt" ? parsed.text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_ALIGNMENT\n([^\n]+)/) : null;
  let aligned: AlignedLine[] = [];
  if (note) {
    try {
      const values: unknown = JSON.parse(note[1]);
      if (Array.isArray(values) && values.length === parsed.cues.length) {
        const seen = new Set<number>();
        for (const value of values) {
          const line = value as AlignedLine;
          const cue = parsed.cues[aligned.length];
          if (!line || !Number.isInteger(line.index) || line.index < 0 || line.index >= lines.length || seen.has(line.index)
            || !Number.isFinite(line.start) || !Number.isFinite(line.end) || line.end <= line.start
            || Math.abs(line.start - cue.start) > .001 || Math.abs(line.end - (cue.end ?? NaN)) > .001 || lines[line.index] !== cue.text
            || (aligned.length && (line.index <= aligned.at(-1)!.index || line.start < aligned.at(-1)!.end))) throw new Error("invalid");
          seen.add(line.index); aligned.push({ index: line.index, start: cue.start, end: cue.end!, ...(line.estimated === true || cue.estimated ? { estimated: true } : {}) });
        }
      }
    } catch { aligned = []; }
  }
  // 초기 버전의 부분 VTT에는 행 ID가 없다. 가사 순서를 유지하며 기존 구간을 이어받는다.
  if (aligned.length !== parsed.cues.length) aligned = [];
  if (!aligned.length && parsed.format === "vtt") {
    let index = 0;
    for (const cue of parsed.cues) {
      const found = lines.findIndex((line, at) => at >= index && line === cue.text);
      if (found < 0 || cue.end === undefined || (aligned.length && cue.start < aligned.at(-1)!.end)) return { ...source, aligned: [] };
      aligned.push({ index: found, start: cue.start, end: cue.end, ...(cue.estimated ? { estimated: true } : {}) }); index = found + 1;
    }
  }
  return { ...source, aligned };
}

export function savedLyricsAlignment(raw: string): LyricsAlignment | null {
  const { aligned, lines, parsed } = existingAlignment(raw);
  if (!aligned.length) return null;
  const known = new Set(aligned.map(line => line.index));
  let omitted: number[] = [], fit: ReferenceFit | undefined;
  const note = parsed.text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_EXCERPT\n([^\n]+)/);
  if (note) try {
    const data = JSON.parse(note[1]);
    if (Array.isArray(data.omitted) && data.omitted.length <= lines.length && data.omitted.every((index: number) => Number.isInteger(index) && index >= 0 && index < lines.length && !known.has(index))
      && Number.isInteger(data.fit?.anchorCount) && data.fit.anchorCount >= 3 && Number.isFinite(data.fit.offsetSeconds) && data.fit.speed >= .5 && data.fit.speed <= 2) { omitted = data.omitted; fit = data.fit; }
  } catch {}
  const estimated = aligned.filter(line => line.estimated).map(line => lines[line.index]);
  return { lyrics: parsed.text, matchedLines: aligned.length - estimated.length, totalLines: lines.length, unmatchedLines: lines.filter((_, index) => !known.has(index) && !omitted.includes(index)), ...(estimated.length ? { estimatedLines: estimated } : {}), ...(fit ? { omittedLines: lines.filter((_, index) => omitted.includes(index)), referenceFit: fit } : {}) };
}

/** 완료된 줄 사이에 있는 미감지 가사만 대상으로 삼는다. */
export function lyricsRetryRanges(raw: string, duration: number): LyricsRetryRange[] {
  const source = existingAlignment(raw), { lines } = source;
  const aligned = source.aligned.filter(line => !line.estimated);
  if (!aligned.length) throw new Error("유지할 시간 가사가 없습니다. 먼저 자동 싱크를 만들어 주세요.");
  const ranges: LyricsRetryRange[] = [];
  let fromLine = 0, start = 0;
  for (const line of [...aligned, { index: lines.length, start: duration, end: duration }]) {
    if (line.index > fromLine && line.start > start) ranges.push({ start, end: Math.min(duration, line.start), fromLine, toLine: line.index, text: lines.slice(fromLine, line.index).join("\n") });
    fromLine = line.index + 1; start = line.end;
  }
  return ranges;
}

export function preciseRetryAnchors(raw: string) {
  return existingAlignment(raw).aligned.filter(line => !line.estimated);
}

function retainedDetails(raw: string, previous: LyricsAlignment, reference: ReferenceCue[]): AlignmentDetails {
  if (!previous.referenceFit) return { reference };
  const excerpt = JSON.parse(parseLyrics(raw).text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_EXCERPT\n([^\n]+)/)![1]);
  return { reference, omitted: excerpt.omitted, fit: previous.referenceFit };
}

/** Fill missing rows proportionally between audio-confirmed anchors, explicitly marked as estimates. */
export function estimateMissingLyrics(raw: string, duration: number): LyricsAlignment {
  const { original, lines, reference } = existingAlignment(raw);
  const previous = savedLyricsAlignment(raw), aligned = preciseRetryAnchors(raw);
  if (!previous || !aligned.length) throw new Error("먼저 음성으로 시간을 찾은 가사가 있어야 추정 시간을 배정할 수 있습니다.");
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1200 || aligned.some(line => line.end > duration + .05)) throw new Error("영상 길이를 확인한 뒤 추정 시간을 배정해 주세요.");
  const details = retainedDetails(raw, previous, reference), omitted = new Set(details.omitted ?? []);
  const boundaries = [{ index: -1, start: 0, end: 0 }, ...aligned, { index: lines.length, start: duration, end: duration }];
  for (let at = 1; at < boundaries.length; at++) {
    const left = boundaries[at - 1], right = boundaries[at];
    const indexes = Array.from({ length: right.index - left.index - 1 }, (_, index) => left.index + index + 1).filter(index => !omitted.has(index));
    const span = Math.min(duration, right.start) - left.end;
    if (!indexes.length || span < indexes.length * .2) continue;
    const weights = indexes.map(index => Math.max(1, [...normalize(lines[index])].length)), total = weights.reduce((sum, value) => sum + value, 0);
    let elapsed = 0;
    indexes.forEach((index, position) => {
      const start = Math.round((left.end + span * elapsed / total) * 1000) / 1000;
      elapsed += weights[position];
      const end = Math.round(Math.min(right.start, start + 45, left.end + span * elapsed / total) * 1000) / 1000;
      if (end - start >= .2) aligned.push({ index, start, end, estimated: true });
    });
  }
  aligned.sort((a, b) => a.index - b.index);
  return alignedResult(original, lines, aligned, duration, details);
}

function insertable(line: AlignedLine, aligned: AlignedLine[]) {
  return !aligned.some(saved => saved.index === line.index
    || (saved.index < line.index ? saved.end > line.start : saved.start < line.end));
}

export function retryPreciseLyricsAlignment(raw: string, data: unknown, duration: number): LyricsAlignment {
  const { original, lines, reference } = existingAlignment(raw), aligned = preciseRetryAnchors(raw);
  const previous = savedLyricsAlignment(raw);
  if (!previous) throw new Error("유지할 시간 가사를 확인해 주세요.");
  const excerpt = previous.referenceFit ? JSON.parse(parseLyrics(raw).text.match(/(?:^|\n\n)NOTE MEDIA_ARCHIVE_LYRICS_EXCERPT\n([^\n]+)/)![1]) : null;
  let added = 0;
  for (const line of preciseCandidates(lines, data, duration).sort((a, b) => a.index - b.index)) {
    if (line.score < .12 || line.coverage < .25 || line.end - line.start > 45 || excerpt?.omitted.includes(line.index) || !insertable(line, aligned)) continue;
    aligned.push({ index: line.index, start: line.start, end: Math.min(duration, line.end) }); added++;
  }
  if (!added) return previous;
  aligned.sort((a, b) => a.index - b.index);
  const result = alignedResult(original, lines, aligned, duration, { reference, ...(excerpt ? { omitted: excerpt.omitted, fit: previous.referenceFit } : {}) });
  return previous.estimatedLines?.length ? estimateMissingLyrics(result.lyrics, duration) : result;
}

export function retryLyricsAlignment(raw: string, attempts: { range: LyricsRetryRange; words: RecognizedWord[] }[], duration: number): LyricsAlignment {
  const { original, lines, reference } = existingAlignment(raw), aligned = preciseRetryAnchors(raw);
  const previous = savedLyricsAlignment(raw);
  if (!previous) throw new Error("유지할 시간 가사를 확인해 주세요.");
  let added = 0;
  for (const { range, words } of attempts) {
    // 앞뒤 완료 구간의 단어는 재배정하지 않는다.
    const selected = words.filter(word => word.start >= range.start && word.end <= range.end);
    try {
      const found = alignLyrics(lines.slice(range.fromLine, range.toLine).join("\n"), selected, duration, true);
      const recovered = existingAlignment(found.lyrics).aligned;
      for (const line of recovered) {
        const index = range.fromLine + line.index;
        if (insertable({ ...line, index }, aligned) && line.start >= range.start && line.end <= range.end) { aligned.push({ ...line, index }); added++; }
      }
    } catch (error) { if (!(error instanceof LyricsMatchError)) throw error; }
  }
  if (!added) return previous;
  aligned.sort((a, b) => a.index - b.index);
  const result = alignedResult(original, lines, aligned, duration, retainedDetails(raw, previous, reference));
  return previous.estimatedLines?.length ? estimateMissingLyrics(result.lyrics, duration) : result;
}

/** 음성에서 인식한 단어의 시각과 가사를 순서대로 대조한다. 인식되지 않은 줄의 시간을 임의로 만들지 않는다. */
export function alignLyrics(raw: string, words: RecognizedWord[], duration: number, retry = false): LyricsAlignment {
  const { original, lines, reference } = lyricsSource(raw);
  const expected = lines.map(normalize);
  const needle = expected.join("");
  const observed: { char: string; start: number; end: number }[] = [];
  let previousEnd = 0;
  for (const word of words) {
    if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0 || word.end <= word.start || word.start >= duration || word.start < previousEnd - .1) continue;
    const chars = [...normalize(word.text)];
    const start = Math.max(previousEnd, word.start), end = Math.min(duration, word.end);
    if (end <= start) continue;
    chars.forEach((char, index) => observed.push({ char, start: start + (end - start) * index / chars.length, end: start + (end - start) * (index + 1) / chars.length }));
    if (chars.length) previousEnd = end;
  }
  const target = [...needle], source = observed.map(item => item.char);
  if (!target.length || !source.length) throw new LyricsMatchError("노래에서 가사와 대조할 음성을 찾지 못했습니다. 기존 가사는 유지합니다.");
  const columns = source.length + 1;
  if ((target.length + 1) * columns > 32_000_000) throw new Error("가사 또는 음성 인식 결과가 너무 깁니다. 한 곡이 담긴 영상에서 분석해 주세요.");
  // 영상 앞뒤의 대화는 건너뛰고 가사 전체를 대조하는 반전역 정렬. 추적 정보는 셀당 1바이트로 제한한다.
  const trace = new Uint8Array((target.length + 1) * columns);
  let previous = new Int32Array(columns), current = new Int32Array(columns);
  for (let i = 1; i <= target.length; i++) {
    current[0] = -i;
    for (let j = 1; j < columns; j++) {
      const diagonal = previous[j - 1] + (target[i - 1] === source[j - 1] ? 2 : -2);
      const skipLyric = previous[j] - 1, skipAudio = current[j - 1] - 1;
      const score = Math.max(diagonal, skipLyric, skipAudio);
      current[j] = score;
      trace[i * columns + j] = score === diagonal ? 1 : score === skipLyric ? 2 : 3;
    }
    [previous, current] = [current, previous];
  }
  let j = 0;
  for (let at = 1; at < columns; at++) if (previous[at] > previous[j]) j = at;
  let i = target.length;
  const matches = new Int32Array(target.length).fill(-1);
  while (i > 0 && j > 0) {
    const direction = trace[i * columns + j];
    if (direction === 1) { if (target[i - 1] === source[j - 1]) matches[i - 1] = j - 1; i--; j--; }
    else if (direction === 2) i--;
    else j--;
  }
  const aligned: AlignedLine[] = [];
  let offset = 0;
  for (let line = 0; line < lines.length; line++) {
    const length = [...expected[line]].length;
    const indexes = [...matches.slice(offset, offset + length)].filter(index => index >= 0); offset += length;
    const first = indexes[0], last = indexes[indexes.length - 1];
    const reliable = indexes.length >= Math.min(4, length) && indexes.length / length >= .65
      && indexes.length / (last - first + 1) >= .55 && observed[last].end - observed[first].start <= Math.max(8, length * .8);
    if (!reliable) continue;
    aligned.push({ index: line, start: observed[first].start, end: observed[last].end });
  }
  if (!aligned.length || (!retry && aligned.length / lines.length < .4)) throw new LyricsMatchError("노래와 등록된 가사의 일치가 부족해 자동 싱크를 만들지 않았습니다. 같은 곡·언어의 원문 가사인지 확인해 주세요.");
  return alignedResult(original, lines, aligned, duration, { reference });
}
