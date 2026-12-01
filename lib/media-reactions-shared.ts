export const REACTION_OPTIONS = [
  { emoji: "🔥", label: "킬링파트" },
  { emoji: "💖", label: "심쿵" },
  { emoji: "😭", label: "감동" },
  { emoji: "👑", label: "레전드" },
] as const;

export type ReactionEmoji = (typeof REACTION_OPTIONS)[number]["emoji"];

export interface ReactionBucket {
  timeSec: number;
  emoji: ReactionEmoji;
  count: number;
}

const MAX_REACTIONS_PER_TRIGGER = 3;
const FORWARD_STEP_TOLERANCE_SEC = 3;

/**
 * 직전 확인 시각(`prevSec`)에서 현재 시각(`nextSec`)으로 이동할 때 화면에 띄워야 할 리액션을 고른다.
 * - 정상 순방향 재생(1~2배속·타이머 지연 포함)에서는 건너뛴 정수 초(`prevSec < t <= nextSec`)도 빠짐없이 포함한다.
 * - 탐색(점프)이나 처음 위치에서는 정확히 현재 초(`t === nextSec`)에 등록된 리액션만 띄운다.
 */
export function pickDueReactions(
  buckets: readonly ReactionBucket[],
  prevSec: number | null,
  nextSec: number,
): ReactionBucket[] {
  if (!buckets.length || !Number.isFinite(nextSec) || nextSec < 0) return [];
  if (prevSec !== null && prevSec === nextSec) return [];

  const isForwardStep =
    prevSec !== null &&
    nextSec > prevSec &&
    nextSec - prevSec <= FORWARD_STEP_TOLERANCE_SEC;

  const matched = buckets.filter(bucket =>
    isForwardStep
      ? bucket.timeSec > prevSec && bucket.timeSec <= nextSec
      : bucket.timeSec === nextSec,
  );

  if (matched.length <= 1) return [...matched];
  return [...matched]
    .sort((a, b) => a.timeSec - b.timeSec || b.count - a.count)
    .slice(0, MAX_REACTIONS_PER_TRIGGER);
}
