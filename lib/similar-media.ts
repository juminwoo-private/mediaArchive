// 재생 화면 "비슷한 영상" 고르기: 같은 인물 3점 + 겹치는 태그마다 1점.
// 지금 영상과 이미 다 본 영상은 빼고, 점수가 같으면 최근에 추가한 영상부터.
import type { WatchState } from "@/lib/media-filter";

const PERSON_SCORE = 3;
export const SIMILAR_LIMIT = 8;

interface SimilarSource {
  id: string;
  createdAt: string | Date;
  watchState?: WatchState;
  person?: { name: string } | null;
  tags?: { tag: { name: string } }[];
}

export function pickSimilarMedia<T extends SimilarSource>(current: SimilarSource, candidates: T[], limit = SIMILAR_LIMIT): T[] {
  const currentTags = new Set(current.tags?.map(mt => mt.tag.name));
  const personName = current.person?.name;
  const scoreOf = (m: T) =>
    (personName && m.person?.name === personName ? PERSON_SCORE : 0) +
    (m.tags?.filter(mt => currentTags.has(mt.tag.name)).length ?? 0);

  return candidates
    .filter(m => m.id !== current.id && m.watchState !== "watched")
    .map(m => ({ media: m, score: scoreOf(m) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || new Date(b.media.createdAt).getTime() - new Date(a.media.createdAt).getTime())
    .slice(0, limit)
    .map(({ media }) => media);
}
