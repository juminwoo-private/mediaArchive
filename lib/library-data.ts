// 로그인 사용자별 라이브러리 상태(즐겨찾기·이어보기) 조회 (서버 전용)
import { prisma } from "@/lib/prisma";
import type { WatchState } from "@/lib/media-filter";

// 이 시간보다 적게 본 영상은 이어보기 대상에서 뺀다 (잠깐 열어 본 영상 제외)
export const RESUME_MIN_SEC = 15;

export interface ProgressInfo {
  position: number;
  duration: number;
  completed: boolean;
  updatedAt: Date;
}

export async function getUserMediaState(
  userId: string | null,
  options?: { mediaIds?: string[]; skipProgress?: boolean },
) {
  if (!userId) return { favorites: new Set<string>(), progress: new Map<string, ProgressInfo>() };
  const mediaIds = options?.mediaIds;
  if (mediaIds && mediaIds.length === 0) {
    return { favorites: new Set<string>(), progress: new Map<string, ProgressInfo>() };
  }
  const mediaScope = mediaIds ? { mediaId: { in: mediaIds } } : {};
  const [favorites, progress] = await Promise.all([
    prisma.favorite.findMany({ where: { userId, ...mediaScope }, select: { mediaId: true } }),
    options?.skipProgress
      ? Promise.resolve([])
      : prisma.watchProgress.findMany({ where: { userId, ...mediaScope } }),
  ]);
  return {
    favorites: new Set(favorites.map(f => f.mediaId)),
    progress: new Map(progress.map(p => [p.mediaId, p])),
  };
}

export type UserMediaState = Awaited<ReturnType<typeof getUserMediaState>>;

/** 카드에 표시할 시청 진행률(0~1). 다 봤거나 거의 안 봤으면 undefined */
export function progressRatio(info?: ProgressInfo): number | undefined {
  if (!info || info.completed || info.position < RESUME_MIN_SEC || info.duration <= 0) return undefined;
  return Math.min(1, info.position / info.duration);
}

/** 시청 상태 필터·카드 표시용 */
export function watchState(info?: ProgressInfo): WatchState {
  if (info?.completed) return "watched";
  return progressRatio(info) === undefined ? "unwatched" : "watching";
}

/** 재생 화면에서 이어서 재생할 위치(초). 없으면 0 */
export function resumePosition(info?: ProgressInfo): number {
  return progressRatio(info) === undefined ? 0 : info!.position;
}
