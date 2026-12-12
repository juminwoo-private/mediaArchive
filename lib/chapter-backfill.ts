// 이미 받은 영상의 챕터를 원본 주소에서 채운다 (서버 전용).
// 영상마다 yt-dlp로 정보만 읽어 몇 초씩 걸리므로, 서버 안에서 한 번에 하나씩 처리하고 화면은 진행 상황을 주기적으로 확인한다.
import { prisma } from "@/lib/prisma";
import { fetchChapters } from "@/lib/downloader";
import { ensureMarkerSchema, saveChaptersIfUntouched } from "@/lib/media-markers";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { isMissavUrl, validateExternalMediaUrl } from "@/lib/url-safety";

export interface ChapterBackfillStatus {
  running: boolean;
  total: number;
  checked: number;
  /** 챕터를 찾아 저장한 영상 수 */
  found: number;
  failed: number;
}

interface BackfillState extends ChapterBackfillStatus {
  /** 이번 서버 실행 중에 이미 확인한 영상 (챕터가 없는 영상을 매번 다시 확인하지 않도록) */
  checkedIds: Set<string>;
}

// 개발 서버 핫 리로드에도 상태가 하나로 유지되도록 globalThis에 보관
const globalBackfill = globalThis as unknown as { __chapterBackfill?: BackfillState };
const state: BackfillState = globalBackfill.__chapterBackfill ??= { running: false, total: 0, checked: 0, found: 0, failed: 0, checkedIds: new Set() };

export function getChapterBackfillStatus(): ChapterBackfillStatus {
  const { running, total, checked, found, failed } = state;
  return { running, total, checked, found, failed };
}

/** 챕터가 없고 원본 주소가 있는 영상을 확인하기 시작한다 (이미 진행 중이면 false) */
export async function startChapterBackfill(user: SessionUser | null = null): Promise<boolean> {
  if (state.running) return false;
  state.running = true;
  try {
    await ensureMarkerSchema();
    const withChapters = new Set(
      (await prisma.mediaMarker.findMany({ where: { kind: "chapter" }, distinct: ["mediaId"], select: { mediaId: true } })).map(m => m.mediaId),
    );
    const targets = (await prisma.media.findMany({ where: { AND: visibleMediaWhere(user), sourceUrl: { not: null } }, select: { id: true, sourceUrl: true } }))
      .filter(m => m.sourceUrl && !isMissavUrl(m.sourceUrl) && validateExternalMediaUrl(m.sourceUrl).ok && !withChapters.has(m.id) && !state.checkedIds.has(m.id));
    Object.assign(state, { total: targets.length, checked: 0, found: 0, failed: 0 });

    void (async () => {
      try {
        for (const media of targets) {
          try {
            const chapters = await fetchChapters(media.sourceUrl!);
            if (chapters.length > 0 && await saveChaptersIfUntouched(media.id, chapters)) {
              state.found++;
            }
          } catch {
            state.failed++;
          }
          state.checked++;
          state.checkedIds.add(media.id);
        }
      } finally {
        state.running = false;
      }
    })();
    return true;
  } catch (error) {
    state.running = false;
    throw error;
  }
}
